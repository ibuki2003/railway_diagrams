import { memo, useEffect, useMemo, useState } from "react";
import { formatTime, typeColor } from "./format";
import { type Diagram, type EndKind, type Stop, type Train, arrOf, depOf, railwayName } from "./model";
import type { Here } from "./location";
import { railwayById } from "./mt3d";

export interface View {
  /** 左端の時刻 (分) */
  t0: number;
  /** 1 分あたりの px */
  pxPerMin: number;
}

export interface Marker {
  row: number;
  lane: number;
  time: number;
  /** 印の横に添える文字 */
  label?: string;
  /** 文字を印の下側に置く (上り下りの乗換先が重ならないように) */
  below?: boolean;
}

export const PAD_TOP = 22;
/** 最下段の駅の下に出す乗換路線の札 (駅の中心から 17px) や、下側の時刻ラベル (約 15px) が収まる余白 */
export const PAD_BOTTOM = 20;
/** 駅名の帯の幅の目安。ここに掛かるラベルは駅名と重なるので出さない */
const STATION_NAME_WIDTH = 60;
/** 停車の段 (Stop.lane) 1 つあたりのずれ (px) */
const LANE_PX = 2.5;

/** 図の主路線以外の区間 (並行・共用する他路線) の線の色 */
const SUB_COLOR = "#b4b4b4";

/** 区間の線の色。主路線は種別の色、それ以外は灰色 */
const segmentColor = (diagram: Diagram, s: Stop) => (diagram.main.has(s.railway) ? typeColor(s.type) : SUB_COLOR);

/** 段 0, 1, 2, 3, … を 0, +1, -1, +2, … 段ぶん駅の行から上下にずらす */
const laneOffset = (lane: number) => LANE_PX * (lane % 2 ? (lane + 1) / 2 : -lane / 2);

interface Props {
  diagram: Diagram;
  width: number;
  pxPerKm: number;
  view: View;
  /**
   * 時間軸をせん断する量 (分/km)。下へ 1 km 進むごとにこの分だけ左へずらすので、この速さで下へ進む列車は垂直になる。
   * view.t0 や時刻の目盛りの文字は、図の上端 (km = 0) での時刻を指す
   */
  shear: number;
  cursor?: number;
  /** 今の時刻 (分) */
  now: number;
  /** 現在地の駅・駅間 */
  here?: Here;
  /** どこかで列車が選択されているか (選択中は他の列車を薄くする) */
  focused: boolean;
  selected?: Train;
  highlighted: Set<Train>;
  markers: Marker[];
  onHover: TrainHandler;
  onSelect: TrainHandler;
}

/** 参照が変わると全列車を描き直すので、安定した関数を渡す */
export type TrainHandler = (diagram: Diagram, train: Train | undefined) => void;

/** 図の中で分かれていても (環状線の周回など) 同じ列車か */
const sameTrain = (t: Train, selected?: Train) => !!selected && t.chain === selected.chain;

export function DiagramView(p: Props) {
  const { diagram, width, pxPerKm, view, shear } = p;
  const maxKm = diagram.rows.at(-1)!.km;
  const height = PAD_TOP + maxKm * pxPerKm + PAD_BOTTOM;
  /** 時刻 t に、図の位置 km での x */
  const x = (t: number, km = 0) => (t - view.t0 - km * shear) * view.pxPerMin;
  const y = (km: number) => PAD_TOP + km * pxPerKm;
  const rowX = (t: number, row: number) => x(t, diagram.rows[row].km);
  const rowY = (row: number, lane = 0) => y(diagram.rows[row].km) + laneOffset(lane);
  const stopY = (s: Stop) => rowY(s.row, s.lane);
  /** 時刻 t の縦線 (せん断すると斜めになる) */
  const timeLine = (t: number) => {
    const [y1, y2] = [PAD_TOP - 4, height - PAD_BOTTOM];
    return { x1: x(t, (y1 - PAD_TOP) / pxPerKm), x2: x(t, maxKm), y1, y2 };
  };

  // 目盛り間隔はズームに合わせて変える。せん断すると下端ではより後の時刻が見える
  const tick = [1, 2, 5, 10, 15, 30, 60].find((m) => m * view.pxPerMin >= 8) ?? 60;
  const label = [5, 10, 15, 30, 60, 120].find((m) => m * view.pxPerMin >= 40) ?? 120;
  const tStart = view.t0 + maxKm * Math.min(0, shear);
  const tEnd = view.t0 + width / view.pxPerMin + maxKm * Math.max(0, shear);
  const ticks: number[] = [];
  for (let t = Math.ceil(tStart / tick) * tick; t <= tEnd; t += tick) ticks.push(t);

  // 選択列車 (環状線の周回など、図の中で分かれた同じ列車を含む) の各駅の発着点と時刻、乗換先の発車時刻。
  // 重なるものは先に置いたほうを残す
  const runs = diagram.trains.filter(
    (t) => sameTrain(t, p.selected) && depOf(t.stops.at(-1)!) >= tStart && arrOf(t.stops[0]) <= tEnd,
  );
  // 操作した区間を先に置き、ラベルが重なったときに優先する
  runs.sort((a, b) => Number(b === p.selected) - Number(a === p.selected));
  const dots = runs
    .flatMap((t) => t.stops)
    .flatMap((s) => {
      const cy = stopY(s);
      return s.arr !== undefined && s.dep !== undefined && s.arr !== s.dep
        ? [
            { cx: rowX(s.arr, s.row), cy },
            { cx: rowX(s.dep, s.row), cy },
          ]
        : [{ cx: rowX(arrOf(s), s.row), cy }];
    });
  const labels = placeLabels(
    [
      ...runs.flatMap((t) =>
        t.stops.map((s, i, stops): LabelSpec => {
          const cy = stopY(s);
          const ax = rowX(arrOf(s), s.row) - 5;
          const dx = rowX(depOf(s), s.row) + 5;
          // 線が通らない側 (下りなら右上・左下、上りなら右下・左上) を優先する
          const neighbor = stops[i + 1] ?? stops[i - 1];
          const down = neighbor.row > s.row === (neighbor === stops[i + 1]);
          const [ra, rb, la, lb] = [
            { x: dx, y: cy - 4 },
            { x: dx, y: cy + 12 },
            { x: ax, y: cy + 12, end: true },
            { x: ax, y: cy - 4, end: true },
          ];
          return {
            text: stopTimeText(s),
            className: "stop-time",
            positions: down ? [ra, la, rb, lb] : [rb, lb, ra, la],
          };
        }),
      ),
      ...p.markers.flatMap((m): LabelSpec[] => {
        if (!m.label) return [];
        const [above, below] = [
          { x: rowX(m.time, m.row) + 6, y: rowY(m.row, m.lane) - 5 },
          { x: rowX(m.time, m.row) + 6, y: rowY(m.row, m.lane) + 12 },
        ];
        return [{ text: m.label, positions: m.below ? [below, above] : [above, below] }];
      }),
    ],
    width,
  );

  return (
    <svg className="diagram" width={width} height={height}>
      {diagram.rows.map((r, i) => (
        <line key={i} className="row" x1={0} x2={width} y1={y(r.km)} y2={y(r.km)} />
      ))}

      {p.here?.spans.map(([a, b]) => {
        // 駅は行のまわりの細い帯、駅間は 2 駅の行の間の帯
        const [y0, y1] = a === b ? [rowY(a) - 4, rowY(a) + 4] : [rowY(a), rowY(b)];
        return (
          <rect
            key={`${a},${b}`}
            className={p.here!.nearest ? "here nearest" : "here"}
            x={0}
            width={width}
            y={y0}
            height={y1 - y0}
          />
        );
      })}

      {ticks.map((t) => (
        <g key={t} className={t % 60 === 0 ? "tick hour" : t % 10 === 0 ? "tick ten" : "tick"}>
          <line {...timeLine(t)} />
          {t % label === 0 && (
            <text x={x(t)} y={PAD_TOP - 8} textAnchor="middle">
              {formatTime(t)}
            </text>
          )}
        </g>
      ))}

      {/* (せん断した分, km) → 画面。せん断は線の座標に織り込み、ここでは拡大縮小と平行移動だけにする
          (斜めの成分を含む変換は、ブラウザによっては描画が遅い) */}
      <g transform={`translate(${x(0)} ${PAD_TOP}) scale(${view.pxPerMin} ${pxPerKm})`}>
        <Trains
          diagram={diagram}
          laneKm={LANE_PX / pxPerKm}
          shear={shear}
          focused={p.focused}
          selected={p.selected}
          highlighted={p.highlighted}
          onHover={p.onHover}
          onSelect={p.onSelect}
        />
      </g>

      <EndMarks
        diagram={diagram}
        x={(t, s) => rowX(t, s.row)}
        y={stopY}
        width={width}
        focused={p.focused}
        selected={p.selected}
        highlighted={p.highlighted}
      />

      <g className="labels">
        {p.markers.map((m, i) => (
          <circle key={i} className="marker" cx={rowX(m.time, m.row)} cy={rowY(m.row, m.lane)} r={4} />
        ))}
        {dots.map((d, i) => (
          <circle key={i} className="stop-dot" cx={d.cx} cy={d.cy} r={2.5} />
        ))}
        {labels.map((l, i) => (
          <text key={i} className={l.className} x={l.x} y={l.y}>
            {l.text}
          </text>
        ))}
      </g>

      <line className="now" {...timeLine(p.now)} />

      {p.cursor !== undefined && <line className="cursor" {...timeLine(p.cursor)} />}

      {/* 駅名は横に動かしても左端に残るよう、最前面に重ねる */}
      <StationNames diagram={diagram} y={y} width={width} />
    </svg>
  );
}

/** 乗換路線の札の大きさ (px) と、駅名の中心から札の上端までの距離 */
const ICON_SIZE = 11;
const ICON_GAP = 1;
const ICON_TOP = 6;

interface TransferIcon {
  color: string;
  /** 札に書く文字 (路線名の 1 文字目) */
  char: string;
  names: string[];
}

/** 乗り換えられる路線の札。色と文字が同じ路線は 1 枚にまとめる */
function transferIcons(railways: string[]): TransferIcon[] {
  const m = new Map<string, TransferIcon>();
  for (const id of railways) {
    const name = railwayName(id);
    const color = railwayById.get(id)?.color ?? "#888";
    const char = [...name][0] ?? "";
    const icon = m.get(color + char) ?? { color, char, names: [] };
    icon.names.push(name);
    m.set(color + char, icon);
  }
  return [...m.values()];
}

/** 文字列を、max px に収まるよう「・」の区切りで折り返す */
function wrapNames(names: string[], max: number): string[] {
  const lines: string[] = [];
  for (const n of names) {
    const last = lines.at(-1);
    if (last !== undefined && textWidth(`${last}・${n}`) <= max) lines[lines.length - 1] = `${last}・${n}`;
    else lines.push(n);
  }
  return lines;
}

const TIP_LINE = 15;

/**
 * 駅名と、その下に乗り換えられる路線の札。
 * 駅名と札を囲む範囲にカーソルを乗せると、乗換路線の名前を出す。
 * タップでは指を離しても残し、他の場所をタップしたら消す
 */
function StationNames({ diagram, y, width }: { diagram: Diagram; y: (km: number) => number; width: number }) {
  const [hover, setHover] = useState<number>();
  useEffect(() => {
    if (hover === undefined) return;
    const clear = (e: PointerEvent) => {
      if ((e.target as Element).closest?.(`[data-station-hit="${hover}"]`)) return;
      setHover(undefined);
    };
    document.addEventListener("pointerdown", clear, true);
    return () => document.removeEventListener("pointerdown", clear, true);
  }, [hover]);
  const items = diagram.rows.map((r) => {
    const icons = transferIcons(r.transfers);
    const cy = y(r.km);
    const nameWidth = textWidth(r.name) + (r.note ? textWidth(` (${r.note})`) * (9 / 11) : 0);
    const iconsWidth = icons.length * (ICON_SIZE + ICON_GAP);
    return { r, icons, cy, width: Math.max(nameWidth, iconsWidth) };
  });
  const tip = hover !== undefined ? items[hover] : undefined;
  const tipLines = tip
    ? wrapNames(
        tip.icons.flatMap((i) => i.names),
        width - 24,
      )
    : [];
  // 図の下端からはみ出すなら駅名の上に出す
  const tipHeight = tipLines.length * TIP_LINE + 4;
  const bottom = y(diagram.rows.at(-1)!.km) + PAD_BOTTOM;
  const below = tip ? tip.cy + ICON_TOP + ICON_SIZE + 4 : 0;
  const tipY = below + tipHeight <= bottom || !tip ? below : Math.max(0, tip.cy - 10 - tipHeight);
  return (
    <g className="station-names">
      {items.map(({ r, icons, cy, width }, i) => (
        <g key={i}>
          <text x={4} y={cy} dy="0.35em">
            {r.name}
            {r.note && <tspan className="note"> ({r.note})</tspan>}
          </text>
          {icons.map((icon, k) => {
            const ix = 4 + k * (ICON_SIZE + ICON_GAP);
            return (
              <g key={k} className="transfer-icon">
                <rect x={ix} y={cy + ICON_TOP} width={ICON_SIZE} height={ICON_SIZE} rx={2} fill={icon.color} />
                <text x={ix + ICON_SIZE / 2} y={cy + ICON_TOP + ICON_SIZE / 2} dy="0.35em">
                  {icon.char}
                </text>
              </g>
            );
          })}
          {icons.length > 0 && (
            <rect
              className="station-hit"
              x={0}
              y={cy - 8}
              width={width + 8}
              height={ICON_TOP + ICON_SIZE + 10}
              data-station-hit={i}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={(e) => e.pointerType === "mouse" && setHover((h) => (h === i ? undefined : h))}
              // 列車の選択解除 (図の余白のクリック) にしない
              onClick={(e) => e.stopPropagation()}
            />
          )}
        </g>
      ))}
      {tip && (
        <g className="station-tooltip">
          <rect x={4} y={tipY} width={Math.max(...tipLines.map(textWidth)) + 8} height={tipHeight} rx={3} />
          {tipLines.map((line, k) => (
            <text key={k} x={8} y={tipY + 2 + TIP_LINE * (k + 0.5)} dy="0.35em">
              {line}
            </text>
          ))}
        </g>
      )}
    </g>
  );
}

interface LabelSpec {
  text: string;
  className?: string;
  /**
   * 置き場所の候補 (優先順)。x, y はベースラインの始点で、end なら x を右端として左へ伸ばす
   */
  positions: { x: number; y: number; end?: boolean }[];
}

interface Label {
  /** 左端の x とベースラインの y */
  x: number;
  y: number;
  text: string;
  className?: string;
}

/** 着発が別なら両方、そうでなければ一方 */
function stopTimeText(s: Stop) {
  if (s.arr !== undefined && s.dep !== undefined && s.arr !== s.dep) return `${formatTime(s.arr)}–${formatTime(s.dep)}`;
  return formatTime(arrOf(s));
}

/** 文字幅の概算 (11px の和文 / 欧文) */
const textWidth = (text: string) => [...text].reduce((w, c) => w + (c.charCodeAt(0) < 0x80 ? 6.5 : 11), 0);

/** 候補の位置のうち、画面外・駅名の帯・先に置いたラベルと重ならない最初の位置に置く */
function placeLabels(specs: LabelSpec[], width: number): Label[] {
  const placed: { l: Label; x1: number; y0: number }[] = [];
  for (const spec of specs) {
    const w = textWidth(spec.text);
    for (const pos of spec.positions) {
      const l: Label = { x: pos.end ? pos.x - w : pos.x, y: pos.y, text: spec.text, className: spec.className };
      const x1 = l.x + w;
      const y0 = l.y - 11;
      if (l.x < STATION_NAME_WIDTH || x1 > width) continue;
      if (placed.some((o) => l.x < o.x1 && o.l.x < x1 && y0 < o.l.y && o.y0 < l.y)) continue;
      placed.push({ l, x1, y0 });
      break;
    }
  }
  return placed.map((o) => o.l);
}

interface EndMarksProps {
  diagram: Diagram;
  x: (t: number, s: Stop) => number;
  y: (s: Stop) => number;
  width: number;
  focused: boolean;
  selected?: Train;
  highlighted: Set<Train>;
}

/**
 * 列車の線の両端に小さな丸を付け、別の列車の線と端が接していても切れ目が分かるようにする。
 * そこで運行が始まる/終わる (terminal) なら塗りつぶし、図の外へ続く (through) なら白抜き。
 * 拡大縮小で形が歪まないよう、列車の線とは別に画面座標で描く。
 */
function EndMarks({ diagram, x, y, width, focused, selected, highlighted }: EndMarksProps) {
  const marks: { key: string; cx: number; cy: number; color: string; className: string }[] = [];
  for (const t of diagram.trains) {
    const n = t.stops.length;
    const state = sameTrain(t, selected) ? " selected" : highlighted.has(t) ? " highlighted" : focused ? " dim" : "";
    const ends: [string, EndKind, Stop, Stop, number][] = [
      // [位置, 種類, 端の停車, 端の区間の種別を持つ停車, 端の時刻]
      ["s", t.start, t.stops[0], t.stops[0], arrOf(t.stops[0])],
      ["e", t.end, t.stops[n - 1], t.stops[n - 2], depOf(t.stops[n - 1])],
    ];
    for (const [pos, kind, s, typed, time] of ends) {
      const cx = x(time, s);
      if (cx < -10 || cx > width + 10) continue;
      marks.push({
        key: t.id + pos,
        cx,
        cy: y(s),
        color: segmentColor(diagram, typed),
        className: `end-mark ${kind}${state}`,
      });
    }
  }
  return (
    <g className="end-marks">
      {marks.map((m) => (
        <circle key={m.key} className={m.className} cx={m.cx} cy={m.cy} stroke={m.color} fill={m.color} />
      ))}
    </g>
  );
}

interface TrainsProps {
  diagram: Diagram;
  /** 停車の段 1 つぶんのずれ (km 単位) */
  laneKm: number;
  /** 時間軸のせん断 (分/km) */
  shear: number;
  focused: boolean;
  selected?: Train;
  highlighted: Set<Train>;
  onHover: TrainHandler;
  onSelect: TrainHandler;
}

/** 列車の線。座標は (分 - km × shear, km) で描き、拡大縮小と平行移動は親の transform に任せる */
const Trains = memo(function Trains({
  diagram,
  laneKm,
  shear,
  focused,
  selected,
  highlighted,
  onHover,
  onSelect,
}: TrainsProps) {
  const paths = useMemo(
    () => diagram.trains.map((t) => trainPaths(diagram, t, laneKm, shear)),
    [diagram, laneKm, shear],
  );
  return (
    <g className={focused ? "trains focused" : "trains"}>
      {paths.map((segs, i) => {
        const train = diagram.trains[i];
        const cls = sameTrain(train, selected)
          ? "train selected"
          : highlighted.has(train)
            ? "train highlighted"
            : "train";
        return (
          <g
            key={train.id}
            className={cls}
            onPointerEnter={() => onHover(diagram, train)}
            onPointerLeave={() => onHover(diagram, undefined)}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(diagram, train);
            }}
          >
            {segs.legs.map((l, j) => (
              <path key={j} d={l.d} stroke={l.color} />
            ))}
            <path className="hit" d={segs.all} />
          </g>
        );
      })}
    </g>
  );
});

/** 種別が変わるところで線を分け、色を変える */
function trainPaths(diagram: Diagram, train: Train, laneKm: number, shear: number) {
  // 停車の線分 (着〜発)。段の分だけ駅の行からずらす (せん断は段によらず駅の行の位置で決める)
  const pts = (s: Stop) => {
    const rowKm = diagram.rows[s.row].km;
    const km = rowKm + (laneOffset(s.lane) / LANE_PX) * laneKm;
    const dt = rowKm * shear;
    return `${arrOf(s) - dt},${km} ${depOf(s) - dt},${km}`;
  };
  const legs: { d: string; color: string }[] = [];
  let all = "";
  train.stops.forEach((s, i) => {
    all += (i === 0 ? "M" : "L") + pts(s);
    const next = train.stops[i + 1];
    if (!next) return;
    const color = segmentColor(diagram, s);
    const last = legs.at(-1);
    if (last?.color === color) last.d += ` L${pts(next)}`;
    else legs.push({ d: `M${pts(s)} L${pts(next)}`, color });
  });
  return { legs, all };
}
