// 区間図で選んだ列車を軸にした乗り継ぎ。
// 図の始点からその列車に乗るまで (before) と、その列車から図の終点まで (after) を探す。
//
// 乗り換えは同じ行 (乗換可能な駅) で、着いた分以降に発車する列車へ。最低乗換時間は設けない。
// 区間図の列車はすべて図の向きに進むので、行の番号が増える向きにだけ探せばよい。

import type { Marker } from "./Diagram";
import { formatTime, shortTypeName, typeName } from "./format";
import { type Diagram, type Train, arrOf } from "./model";

/** 1 本の列車に乗る区間 (停車の添字) */
export interface Ride {
  train: Train;
  board: number;
  alight: number;
}

export interface Journey {
  /** この乗り継ぎが何として最適か (「最速」「乗換最少」など)。同じ乗り継ぎは 1 つにまとめる */
  kinds: string[];
  /** 時刻順。選んだ列車を含む */
  rides: Ride[];
}

/** 乗換回数の上限 */
const MAX_TRANSFERS = 5;

const boardStop = (r: Ride) => r.train.stops[r.board];
const alightStop = (r: Ride) => r.train.stops[r.alight];

/** 探索の途中結果: ある行に着ける (出られる) 時刻と、そこまでの乗車。from は 1 つ前 (後) の乗車 */
interface Label {
  time: number;
  ride: Ride;
  from?: Label;
}

const chainOf = (l: Label): Ride[] => {
  const out: Ride[] = [];
  for (let x: Label | undefined = l; x; x = x.from) out.push(x.ride);
  return out;
};

/**
 * 乗換回数ごとに、各行へ最も早く着く時刻を広げていく (RAPTOR の要領)。
 * 前の回より早く着ける行だけを記録するので、回ごとの記録は乗換回数と時刻のパレート最適になる。
 * reverse では向きを入れ替え、各行を最も遅く出て間に合う時刻を求める。
 */
function search(diagram: Diagram, selected: Train, reverse: boolean): Label[][] {
  const better = (a: number, b: number) => (reverse ? a > b : a < b);
  const best = new Map<number, Label>();
  const rounds: Label[][] = [];
  const record = (round: Map<number, Label>, row: number, label: Label) => {
    const cur = round.get(row) ?? best.get(row);
    if (!cur || better(label.time, cur.time)) round.set(row, label);
  };

  const last = selected.stops.length - 1;
  let round = new Map<number, Label>();
  selected.stops.forEach((s, i) => {
    if (reverse ? i === last : i === 0) return;
    const ride = reverse ? { train: selected, board: i, alight: last } : { train: selected, board: 0, alight: i };
    record(round, s.row, { time: reverse ? s.dep! : arrOf(s), ride });
  });

  for (let k = 0; ; k++) {
    for (const [row, l] of round) best.set(row, l);
    rounds.push([...round.values()]);
    if (k === MAX_TRANSFERS || round.size === 0) break;
    const prev = round;
    round = new Map();
    for (const train of diagram.trains) {
      if (train.chain === selected.chain) continue;
      const n = train.stops.length;
      // 乗る (reverse では降りる) 停車を決めたら、その先の停車すべてに記録する
      let fixed = -1;
      for (let step = 0; step < n; step++) {
        const i = reverse ? n - 1 - step : step;
        const s = train.stops[i];
        if (fixed >= 0) {
          if (reverse ? s.dep !== undefined : true) {
            const ride = reverse ? { train, board: i, alight: fixed } : { train, board: fixed, alight: i };
            const from = best.get(train.stops[fixed].row)!;
            record(round, s.row, { time: reverse ? s.dep! : arrOf(s), ride, from });
          }
          continue;
        }
        const l = prev.get(s.row) ?? undefined;
        if (!l || l.ride.train.chain === train.chain) continue;
        const ok = reverse ? i > 0 && arrOf(s) <= l.time : i < n - 1 && s.dep !== undefined && s.dep >= l.time;
        if (ok) fixed = i;
      }
    }
  }
  return rounds;
}

/** 同じ乗り継ぎ (列車と乗換駅の並びが同じ) は 1 つにまとめる */
function collect(candidates: { kind: string; rides: Ride[] }[]): Journey[] {
  const out = new Map<string, Journey>();
  for (const c of candidates) {
    const key = c.rides
      .map(
        (r, i) => `${r.train.id}@${i > 0 ? boardStop(r).row : ""}/${i < c.rides.length - 1 ? alightStop(r).row : ""}`,
      )
      .join(">");
    const j = out.get(key);
    if (j) j.kinds.push(c.kind);
    else out.set(key, { kinds: [c.kind], rides: c.rides });
  }
  return [...out.values()];
}

/** 選んだ列車から図の終点まで */
export function journeysAfter(diagram: Diagram, selected: Train): Journey[] {
  const end = diagram.rows.length - 1;
  const candidates: { kind: string; rides: Ride[] }[] = [];

  const rounds = search(diagram, selected, false);
  const atEnd = rounds.map((r) => r.find((l) => l.ride.train.stops[l.ride.alight].row === end));
  const fewest = atEnd.findIndex((l) => l);
  // 乗り換えずに終点まで行けるなら、その列車自身が乗換最少なので挙げない
  if (fewest > 0) {
    const fastest = atEnd.findLast((l) => l)!;
    candidates.push({ kind: "最速", rides: chainOf(fastest).reverse() });
    candidates.push({ kind: "乗換最少", rides: chainOf(atEnd[fewest]!).reverse() });
  } else if (fewest === 0 && atEnd.some((l, k) => k > 0 && l)) {
    candidates.push({ kind: "最速", rides: chainOf(atEnd.findLast((l) => l)!).reverse() });
  }

  // 選んだ列車の各停車駅から乗り換えて、そのまま図の終点まで行ける列車
  interface Direct {
    rides: Ride[];
    dep: number;
    wait: number;
    type: string;
  }
  const directs: Direct[] = [];
  selected.stops.forEach((s, i) => {
    if (i === 0) return;
    for (const train of diagram.trains) {
      if (train.chain === selected.chain || train.stops.at(-1)!.row !== end) continue;
      const j = train.stops.findIndex((t) => t.row === s.row);
      const t = train.stops[j];
      if (j < 0 || j === train.stops.length - 1 || t.dep === undefined || t.dep < arrOf(s)) continue;
      directs.push({
        rides: [
          { train: selected, board: 0, alight: i },
          { train, board: j, alight: train.stops.length - 1 },
        ],
        dep: t.dep,
        wait: t.dep - arrOf(s),
        type: t.type,
      });
    }
  });
  // 選んだ列車と他の候補のどれよりも早く着く駅が 1 つもない (乗り換えても得のない) ものは除く
  const earliest = new Map<number, number>();
  const offer = (row: number, t: number) => earliest.set(row, Math.min(t, earliest.get(row) ?? Infinity));
  selected.stops.forEach((s, i) => i > 0 && offer(s.row, arrOf(s)));
  const reached = (d: Direct) => d.rides[1].train.stops.slice(d.rides[1].board + 1);
  for (const d of directs) for (const s of reached(d)) offer(s.row, arrOf(s));
  const useful = directs.filter((d) => reached(d).some((s) => arrOf(s) === earliest.get(s.row)));
  pushDirects(candidates, useful, (a, b) => a.dep - b.dep || a.wait - b.wait, "最初");
  return collect(candidates);
}

/** 図の始点から選んだ列車まで */
export function journeysBefore(diagram: Diagram, selected: Train): Journey[] {
  const candidates: { kind: string; rides: Ride[] }[] = [];

  const rounds = search(diagram, selected, true);
  const atStart = rounds.map((r) => r.find((l) => l.ride.train.stops[l.ride.board].row === 0));
  const fewest = atStart.findIndex((l) => l);
  if (fewest > 0) {
    candidates.push({ kind: "最遅出発", rides: chainOf(atStart.findLast((l) => l)!) });
    candidates.push({ kind: "乗換最少", rides: chainOf(atStart[fewest]!) });
  } else if (fewest === 0 && atStart.some((l, k) => k > 0 && l)) {
    candidates.push({ kind: "最遅出発", rides: chainOf(atStart.findLast((l) => l)!) });
  }

  interface Direct {
    rides: Ride[];
    arr: number;
    wait: number;
    type: string;
  }
  // 図の始点から乗って、選んだ列車の各停車駅まで行ける列車
  const directs: Direct[] = [];
  const last = selected.stops.length - 1;
  selected.stops.forEach((s, i) => {
    if (i === last || s.dep === undefined) return;
    for (const train of diagram.trains) {
      if (train.chain === selected.chain || train.stops[0].row !== 0) continue;
      const j = train.stops.findIndex((t) => t.row === s.row);
      if (j <= 0) continue;
      const a = arrOf(train.stops[j]);
      if (a > s.dep) continue;
      directs.push({
        rides: [
          { train, board: 0, alight: j },
          { train: selected, board: i, alight: last },
        ],
        arr: a,
        wait: s.dep - a,
        type: train.stops[j - 1].type,
      });
    }
  });
  // 選んだ列車と他の候補のどれよりも遅く出られる駅が 1 つもないものは除く
  const latest = new Map<number, number>();
  const offer = (row: number, t: number) => latest.set(row, Math.max(t, latest.get(row) ?? -Infinity));
  selected.stops.forEach((s) => s.dep !== undefined && offer(s.row, s.dep));
  const left = (d: Direct) => d.rides[0].train.stops.slice(0, d.rides[0].alight).filter((s) => s.dep !== undefined);
  for (const d of directs) for (const s of left(d)) offer(s.row, s.dep!);
  const useful = directs.filter((d) => left(d).some((s) => s.dep === latest.get(s.row)));
  pushDirects(candidates, useful, (a, b) => b.arr - a.arr || a.wait - b.wait, "最後");
  return collect(candidates);
}

/** 種別ごとに order で最初のものと、待ち時間が最短のもの */
function pushDirects<T extends { rides: Ride[]; wait: number; type: string }>(
  candidates: { kind: string; rides: Ride[] }[],
  directs: T[],
  order: (a: T, b: T) => number,
  word: string,
) {
  const byType = new Map<string, T>();
  for (const d of [...directs].sort(order)) if (!byType.has(d.type)) byType.set(d.type, d);
  for (const [type, d] of byType) candidates.push({ kind: `${word}の${typeName(type)}`, rides: d.rides });
  const shortest = [...directs].sort((a, b) => a.wait - b.wait || order(a, b))[0];
  if (shortest) candidates.push({ kind: "待ち最短", rides: shortest.rides });
}

/** 乗り継ぎに使う列車 (選んだ列車を除く) */
export const journeyTrains = (journeys: Journey[], selected: Train) =>
  new Set(journeys.flatMap((j) => j.rides.map((r) => r.train)).filter((t) => t !== selected));

/**
 * 図に添える印。乗換駅では乗り継ぐ列車の発 (before では降りる列車の着) を、
 * 図の始点・終点では発着時刻と、何として最適かを示す
 */
export function journeyMarkers(diagram: Diagram, selected: Train, journeys: Journey[]): Marker[] {
  const end = diagram.rows.length - 1;
  const marks = new Map<string, { m: Marker; kinds: Set<string> }>();
  const add = (m: Marker, kinds: string[] = []) => {
    const key = `${m.row}|${m.lane}|${m.time}|${m.label}`;
    const cur = marks.get(key) ?? { m, kinds: new Set() };
    kinds.forEach((k) => cur.kinds.add(k));
    marks.set(key, cur);
  };
  for (const j of journeys) {
    const before = j.rides.at(-1)!.train === selected;
    j.rides.forEach((r, i) => {
      if (r.train === selected) return;
      const b = boardStop(r);
      const a = alightStop(r);
      // 始点を出る発、または乗り換えて乗る発
      if (b.row === 0) add({ row: 0, lane: b.lane, time: b.dep!, label: `${formatTime(b.dep!)}発` }, j.kinds);
      else if (i > 0)
        add({ row: b.row, lane: b.lane, time: b.dep!, label: `${formatTime(b.dep!)} ${shortTypeName(b.type)}` });
      // 終点に着く着、または選んだ列車へ乗り換える着
      const t = arrOf(a);
      if (a.row === end) add({ row: end, lane: a.lane, time: t, label: `${formatTime(t)}着`, below: true }, j.kinds);
      else if (before) {
        const type = r.train.stops[r.alight - 1].type;
        add({ row: a.row, lane: a.lane, time: t, label: `${formatTime(t)}着 ${shortTypeName(type)}`, below: true });
      }
    });
  }
  return [...marks.values()].map(({ m, kinds }) =>
    kinds.size ? { ...m, label: `${m.label} ${[...kinds].join("・")}` } : m,
  );
}
