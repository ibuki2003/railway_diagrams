import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiagramView, PAD_BOTTOM, PAD_TOP, type Marker, type TrainHandler, type View } from "./Diagram";
import { directionName, formatTime, rideRailwayNames, shortTypeName, trainTitle, typeColor, typeName } from "./format";
import { useTimeAxisGestures } from "./gestures";
import { type Ride, journeyMarkers, journeyTrains, journeysAfter, journeysBefore } from "./journeys";
import {
  type Connection,
  type Departure,
  type Diagram,
  type Heading,
  type Train,
  buildLineDiagram,
  buildSectionDiagram,
  arrOf,
  runningPace,
  findConnections,
  headingDirections,
  headingOf,
} from "./model";
import { type Calendar } from "./mt3d";
import { locate, useLocation } from "./location";
import { type PageSpec, reversedPath } from "./spec";
import { TrainPanel } from "./TrainPanel";

export interface TrainRef {
  diagram: Diagram;
  train: Train;
}

/** この幅未満では一覧を全画面で開く (style.css と揃える) */
const NARROW = "(max-width: 760px)";

function build(spec: Exclude<PageSpec, { kind: "home" }>, calendar: Calendar): Promise<Diagram[]> {
  if (spec.kind === "line") return buildLineDiagram(spec.railways, calendar).then((d) => [d]);
  return buildSectionDiagram(spec.legs, calendar).then((d) => [d]);
}

/** 今日の曜日の時刻表 (祝日は考えない) と、今の時刻 (始発前は前日の続き) */
function now(): { calendar: Calendar; minutes: number } {
  const d = new Date();
  const m = d.getHours() * 60 + d.getMinutes();
  const day = m < 180 ? (d.getDay() + 6) % 7 : d.getDay();
  return { calendar: day === 0 || day === 6 ? "SaturdayHoliday" : "Weekday", minutes: m < 180 ? m + 1440 : m };
}

/** 今の時刻 (分、now() と同じ置き方)。30 秒ごとに更新する */
function useNowMinutes(): number {
  const get = () => now().minutes + new Date().getSeconds() / 60;
  const [minutes, setMinutes] = useState(get);
  useEffect(() => {
    const id = setInterval(() => setMinutes(get()), 30_000);
    return () => clearInterval(id);
  }, []);
  return minutes;
}

export function DiagramPage({ spec }: { spec: Exclude<PageSpec, { kind: "home" }> }) {
  const [calendar, setCalendar] = useState<Calendar>(() => now().calendar);
  const [loaded, setLoaded] = useState<Diagram[]>();
  const [heading, setHeading] = useState<Heading | "both">("both");
  const [error, setError] = useState<string>();
  const [view, setView] = useState<View>(() => ({ t0: now().minutes - 10, pxPerMin: 8 }));
  const [cursor, setCursor] = useState<number>();
  const [sheared, setSheared] = useState(false);
  const [hover, setHover] = useState<TrainRef>();
  const [selected, setSelected] = useState<TrainRef>();
  // 一覧の開閉は選択とは独立に保つ (閉じても選択は残る)
  const [panelOpen, setPanelOpen] = useState(() => !matchMedia(NARROW).matches);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const mainRef = useRef<HTMLDivElement>(null);
  const nowMinutes = useNowMinutes();
  const [locating, setLocating] = useState(false);
  const location = useLocation(locating);
  const position = location.status === "ok" ? location.position : undefined;

  useEffect(() => {
    let alive = true;
    setSelected(undefined);
    build(spec, calendar).then(
      (d) => alive && setLoaded(d),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [spec, calendar]);

  // 路線図では上り・下りの片方だけを描ける。図ごと差し替えるので、選択中の列車は描き続けるときだけ残す
  const diagrams = useMemo(
    () =>
      heading === "both"
        ? loaded
        : loaded?.map((d) => ({ ...d, trains: d.trains.filter((t) => headingOf(t) === heading) })),
    [loaded, heading],
  );
  // 現在地は描く列車 (上下の絞り込み後) の駅間から求める
  const here = useMemo(
    () => new Map(position ? diagrams?.map((d) => [d, locate(d, position)]) : []),
    [diagrams, position],
  );
  useEffect(() => {
    setSelected((s) => {
      const d = s && diagrams?.find((d) => d.id === s.diagram.id);
      return d?.trains.includes(s!.train) ? { diagram: d, train: s!.train } : undefined;
    });
  }, [diagrams]);
  const headingNames = useMemo(() => {
    const d = loaded?.length === 1 && loaded[0].kind === "line" ? headingDirections(loaded[0]) : undefined;
    return d && { down: d.down ? directionName(d.down) : "下", up: d.up ? directionName(d.up) : "上" };
  }, [loaded]);

  useEffect(() => {
    const el = mainRef.current!;
    const ro = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useTimeAxisGestures(mainRef, view, setView);

  // 列車が一方向にだけ進む図 (区間図、片方向だけの路線図) では、平均の走る速さで時間軸をせん断して列車の線を立てられる
  const oneWay = spec.kind === "section" || heading !== "both";
  const shears = useMemo(
    () => new Map(diagrams?.map((d) => [d.id, oneWay && sheared ? runningPace(d) : 0])),
    [diagrams, oneWay, sheared],
  );

  const onPointerMove = (e: React.PointerEvent) => {
    // タッチでは指を離した位置にカーソルが残るので、マウスのときだけ出す
    if (e.pointerType !== "mouse") return;
    // カーソルの線が指す点を通るよう、せん断した図では図の上端での時刻に直す
    const svg = (e.target as Element).closest?.("svg.diagram");
    const shear = shears.get(svg?.closest("section")?.dataset.id ?? "") ?? 0;
    const km = svg ? (e.clientY - svg.getBoundingClientRect().top - PAD_TOP) / pxPerKm : 0;
    setCursor(view.t0 + (e.clientX - mainRef.current!.getBoundingClientRect().left) / view.pxPerMin + km * shear);
  };

  // 路線図では各駅の乗換先 (一覧にだけ出す)、区間図では選んだ列車を軸にした最適な乗り継ぎ
  const isSection = selected?.diagram.kind === "section";
  // 乗換先の発車は読み込みが重いので、路線図で最初に列車を選んだときに読み込む
  const [departures, setDepartures] = useState<{ diagram: Diagram; list: Departure[] }>();
  useEffect(() => {
    if (!selected || isSection) return;
    let alive = true;
    const diagram = selected.diagram;
    diagram.departures().then((list) => alive && setDepartures({ diagram, list }));
    return () => {
      alive = false;
    };
  }, [selected, isSection]);
  const connections = useMemo(() => {
    if (!selected || isSection) return [];
    const list = departures?.diagram === selected.diagram ? departures.list : [];
    return findConnections(selected.diagram, selected.train, list);
  }, [selected, isSection, departures]);
  const journeys = useMemo(
    () =>
      selected && isSection
        ? {
            before: journeysBefore(selected.diagram, selected.train),
            after: journeysAfter(selected.diagram, selected.train),
          }
        : undefined,
    [selected, isSection],
  );

  // 選択列車からの乗換先・乗り継ぎを、図ごとに強調表示する
  const highlights = useMemo(() => {
    const m = new Map<Diagram, { trains: Set<Train>; markers: Marker[] }>();
    for (const d of diagrams ?? []) m.set(d, { trains: new Set(), markers: [] });
    if (selected && journeys) {
      const all = [...journeys.before, ...journeys.after];
      m.set(selected.diagram, {
        trains: journeyTrains(all, selected.train),
        markers: journeyMarkers(selected.diagram, selected.train, all),
      });
    }
    // 図に描いていない他路線の列車は一覧にだけ出す
    for (const c of connections) {
      if (!c.train) continue;
      const to = m.get(c.diagram)!;
      to.trains.add(c.train);
      to.markers.push({
        row: c.row,
        lane: c.lane,
        time: c.time,
        label: `${formatTime(c.time)} ${shortTypeName(c.type)}`,
        below: c.below,
      });
      m.get(selected!.diagram)!.markers.push({ row: c.from.row, lane: c.from.lane, time: arrOf(c.from) });
    }
    return m;
  }, [diagrams, connections, journeys, selected]);

  const onHover = useCallback<TrainHandler>((diagram, train) => setHover(train && { diagram, train }), []);
  const onSelect = useCallback<TrainHandler>((diagram, train) => setSelected(train && { diagram, train }), []);

  // 一覧から乗換先を選んだら、その発車時刻が見える位置へ移る
  const onSelectConnection = (c: Connection) => {
    if (c.train) setSelected({ diagram: c.diagram, train: c.train });
    showTime(c.time);
  };
  const onSelectRide = (r: Ride) => {
    setSelected({ diagram: selected!.diagram, train: r.train });
    showTime(r.train.stops[r.board].dep!);
  };
  const showTime = (t: number) => {
    if (t < view.t0 || t > view.t0 + size.width / view.pxPerMin) {
      setView((v) => ({ ...v, t0: t - size.width / 3 / v.pxPerMin }));
    }
    if (matchMedia(NARROW).matches) setPanelOpen(false);
  };

  const legend = useMemo(() => {
    const types = new Set(
      diagrams?.flatMap((d) =>
        d.trains.flatMap((t) => t.stops.filter((s) => d.main.has(s.railway)).map((s) => s.type)),
      ),
    );
    // 同じ名前・色の種別 (東急の各停とメトロの普通など) は名前で区別して並べる
    return [...new Map([...types].map((id) => [`${typeName(id)}${typeColor(id)}`, id])).values()];
  }, [diagrams]);

  const totalKm = diagrams?.reduce((s, d) => s + d.rows.at(-1)!.km, 0) ?? 1;
  const pxPerKm = Math.max(4, (size.height - (diagrams?.length ?? 1) * (PAD_TOP + PAD_BOTTOM + 28)) / totalKm);

  return (
    <div className="app">
      <header>
        <h1>
          <a href="./">Railway Diagrams</a>
        </h1>
        {diagrams && <span className="page-title">{diagrams.map((d) => d.title).join(" / ")}</span>}
        {spec.kind === "section" && (
          <a className="swap" href={reversedPath(spec.legs)} title="上下を入れ換える (逆向きの区間図を開く)">
            ⇅
          </a>
        )}
        <div className="calendar">
          {(["Weekday", "SaturdayHoliday"] as const).map((c) => (
            <label key={c}>
              <input type="radio" checked={calendar === c} onChange={() => setCalendar(c)} />
              {c === "Weekday" ? "平日" : "土休日"}
            </label>
          ))}
        </div>
        {headingNames && (
          <div className="calendar">
            {(["both", "down", "up"] as const).map((h) => (
              <label key={h}>
                <input type="radio" checked={heading === h} onChange={() => setHeading(h)} />
                {h === "both" ? "↑↓両方向" : `${h === "down" ? "↓" : "↑"}${headingNames[h]}`}
              </label>
            ))}
          </div>
        )}
        <label
          className={oneWay ? undefined : "disabled"}
          title={
            oneWay
              ? "平均の走る速さ (停車時間を除く) で進む列車が垂直になるよう、時間軸を斜めにずらす"
              : "片方向だけを表示しているときに使える"
          }
        >
          <input
            type="checkbox"
            checked={oneWay && sheared}
            disabled={!oneWay}
            onChange={(e) => setSheared(e.target.checked)}
          />
          傾きを補正
        </label>
        <button
          className={`locate ${location.status}`}
          onClick={() => setLocating((l) => !l)}
          title={
            location.status === "error" ? location.message : locating ? "現在地の表示をやめる" : "現在地を図に表示する"
          }
        >
          {location.status === "waiting" ? "現在地…" : location.status === "error" ? "現在地 ×" : "現在地"}
        </button>
        <ul className="legend">
          {legend.map((id) => (
            <li key={id}>
              <span className="swatch" style={{ background: typeColor(id) }} />
              {typeName(id)}
            </li>
          ))}
        </ul>
      </header>
      <div className="body">
        <div className="main-column">
          <div
            className="main"
            ref={mainRef}
            onPointerMove={onPointerMove}
            onPointerLeave={() => setCursor(undefined)}
            onClick={() => setSelected(undefined)}
          >
            {diagrams?.map((d) => (
              <section key={d.id} data-id={d.id}>
                {diagrams.length > 1 && <h2>{d.title}</h2>}
                <DiagramView
                  diagram={d}
                  width={size.width}
                  pxPerKm={pxPerKm}
                  view={view}
                  shear={shears.get(d.id) ?? 0}
                  cursor={cursor}
                  now={nowMinutes}
                  here={here.get(d)}
                  focused={selected !== undefined}
                  selected={selected?.diagram === d ? selected.train : undefined}
                  highlighted={highlights.get(d)!.trains}
                  markers={highlights.get(d)!.markers}
                  onHover={onHover}
                  onSelect={onSelect}
                />
              </section>
            )) ?? <p className="loading">{error ?? "読み込み中…"}</p>}
            {hover && <HoverInfo hover={hover} />}
          </div>
          <SelectionBar
            selected={selected}
            panelOpen={panelOpen}
            onTogglePanel={() => setPanelOpen((o) => !o)}
            onClear={() => setSelected(undefined)}
          />
        </div>
        {selected && panelOpen && (
          <TrainPanel
            selected={selected}
            connections={connections}
            journeys={journeys}
            onSelectConnection={onSelectConnection}
            onSelectRide={onSelectRide}
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

function HoverInfo({ hover }: { hover: TrainRef }) {
  const { train } = hover;
  return (
    <div className="hover-info">
      <span className="swatch" style={{ background: typeColor(train.stops[0].type) }} />
      {trainTitle(train)}{" "}
      <small>
        ({train.origin}発 / {train.number})
      </small>
    </div>
  );
}

interface SelectionBarProps {
  selected?: TrainRef;
  panelOpen: boolean;
  onTogglePanel: () => void;
  onClear: () => void;
}

/** 選択中の列車。一覧を閉じても選択していることが分かるよう常に出す */
function SelectionBar({ selected, panelOpen, onTogglePanel, onClear }: SelectionBarProps) {
  if (!selected) {
    return (
      <footer className="selection-bar empty">
        列車をタップ/クリックして選択 · ドラッグで移動 · ピンチ/ホイールで拡大縮小
      </footer>
    );
  }
  const { train } = selected;
  const first = train.stops[0];
  return (
    <footer className="selection-bar">
      <span className="swatch" style={{ background: typeColor(first.type) }} />
      <span className="title">
        {trainTitle(train)}{" "}
        <small>
          {selected.diagram.rows[first.row].name} {formatTime(first.dep!)}発
        </small>
        {selected.diagram.kind === "section" && <small className="ride-railways">{rideRailwayNames(train.stops)}</small>}
      </span>
      <button onClick={onTogglePanel} aria-pressed={panelOpen}>
        {panelOpen ? "一覧を閉じる" : "一覧"}
      </button>
      <button onClick={onClear} aria-label="選択解除">
        ×
      </button>
    </footer>
  );
}
