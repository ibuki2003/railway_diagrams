// mini-tokyo-3d の生データから、描画用のダイヤ (駅の並び + 列車の停車列) を組み立てる。
//
// 図は 2 種類ある。
// - 路線図 (buildLineDiagram): 指定した路線 (直通する路線の列) の全駅を並べる。
//   描くのは主路線の列車だけで、他の路線 (並行・共用するものを含む) は乗換先の発車時刻だけを持つ。
// - 区間図 (buildSectionDiagram): A に停車した後 B に停車する列車だけを、A→B の向きで描く。
//   経路と並行・共用する他の路線の列車も、その区間に重ねて描く。

import {
  type Calendar,
  type DepartureRecord,
  type Timetable,
  calendarOf,
  departuresPath,
  hasTimetable,
  loadTimetables,
  parseTime,
  railwayById,
  railwaysAtGroup,
  sameStationOf,
  stationById,
  titleOf,
  transferGroupOf,
} from "./mt3d";

export interface Row {
  stationIds: string[];
  name: string;
  /** 駅名に添える補足 (区間図で一部の経路にだけある駅の路線名) */
  note?: string;
  /** 縦軸上の位置 (km 換算) */
  km: number;
  /** 乗換可能な駅同士で一致するキー */
  transferKey: string;
  /** 乗り換えられる、図の主路線以外の路線 */
  transfers: string[];
}

export interface Stop {
  row: number;
  /** 着時刻 (分)。始発駅では undefined */
  arr?: number;
  /** 発時刻 (分)。終着駅では undefined */
  dep?: number;
  /** この駅から次の駅までの種別 */
  type: string;
  /** この駅から次の駅までの路線 */
  railway: string;
  /** この駅から次の駅までの方向 (rail-directions.json の ID) */
  direction: string;
  /**
   * 同じ駅で同時に止まっている列車を描き分けるための段 (0 が駅の行そのもの)。
   * 番線ではなく、描画上の重なりを避けるためだけの値
   */
  lane: number;
}

/** 図の端での列車の状態: その駅で運行が始まる/終わる (terminal) か、図の外へ続く (through) か */
export type EndKind = "terminal" | "through";

export interface Train {
  id: string;
  /** 直通運転でつないだ列車全体の ID。図の中で分かれていても同じ列車なら同じ値 */
  chain: string;
  /** つないだ時刻表の ID。読み込む路線の範囲が違う図・発車の間で同じ列車か調べるのに使う */
  timetables: string[];
  number: string;
  origin: string;
  destination: string;
  stops: Stop[];
  start: EndKind;
  end: EndKind;
}

/** 図に描かない列車の発車。この駅から図の外へ出ていく列車 (乗換先の路線など) */
export interface Departure {
  row: number;
  time: number;
  timetables: string[];
  railway: string;
  type: string;
  destination: string;
  direction: string;
}

export interface Diagram {
  id: string;
  /** 路線図か区間図か */
  kind: "line" | "section";
  title: string;
  rows: Row[];
  trains: Train[];
  /**
   * 図の駅から図の外へ出ていく発車 (乗換先)。駅ごとの発車一覧 (plugins/departures.ts が作る) を
   * 必要になったときに読み込む (結果は覚えておく)
   */
  departures: () => Promise<Departure[]>;
  /** 図の主路線。これ以外の路線の区間は控えめに描く */
  main: Set<string>;
}

export const arrOf = (s: Stop) => (s.arr ?? s.dep)!;
export const depOf = (s: Stop) => (s.dep ?? s.arr)!;

/** 図の上で列車が進む向き。down は行の番号が増える (図の下へ進む) 向き */
export type Heading = "down" | "up";
export const headingOf = (t: Train): Heading => (t.stops[1].row > t.stops[0].row ? "down" : "up");

/**
 * 図の列車の平均の走る速さを「1 km あたりの分」で返す (停車時間は除く)。下へ進む向きを正とし、上へ進む列車は負に数える。
 * 区間ごとの所要時間と距離を足し合わせるので、長く走る列車ほど重く数える。列車がなければ 0
 */
export function runningPace(diagram: Diagram): number {
  let minutes = 0;
  let km = 0;
  for (const t of diagram.trains) {
    for (let i = 0; i + 1 < t.stops.length; i++) {
      const [a, b] = [t.stops[i], t.stops[i + 1]];
      minutes += arrOf(b) - depOf(a);
      km += diagram.rows[b.row].km - diagram.rows[a.row].km;
    }
  }
  return km !== 0 ? minutes / km : 0;
}

/** 図の向きごとに、主路線の列車がいちばん多く持つ方向 (rail-directions.json の ID) */
export function headingDirections(diagram: Diagram): Record<Heading, string | undefined> {
  const counts = { down: new Map<string, number>(), up: new Map<string, number>() };
  for (const t of diagram.trains) {
    const m = counts[headingOf(t)];
    for (const s of t.stops) if (diagram.main.has(s.railway)) m.set(s.direction, (m.get(s.direction) ?? 0) + 1);
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { down: top(counts.down), up: top(counts.up) };
}

const stationName = (id: string) => {
  const s = stationById.get(id);
  return s ? titleOf(s.title) : id;
};
export const stationNames = (ids: string[]) => [...new Set(ids.map(stationName))].join(" / ");

export const railwayName = (id: string) => {
  const r = railwayById.get(id);
  return r ? titleOf(r.title) : id;
};
const getRailway = (id: string) => {
  const r = railwayById.get(id);
  if (!r) throw new Error(`unknown railway: ${id}`);
  return r;
};

export function distanceKm(a: string, b: string) {
  const [lng1, lat1] = stationById.get(a)!.coord;
  const [lng2, lat2] = stationById.get(b)!.coord;
  const rad = Math.PI / 180;
  const dx = (lng2 - lng1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  const dy = (lat2 - lat1) * rad;
  return Math.hypot(dx, dy) * 6371;
}

/** 駅名が重ならないための駅間の最小間隔 */
const MIN_GAP_KM = 0.8;

// ---- 時刻表の読み込みと直通のつなぎ ----

interface ChainStop {
  station: string;
  group: string;
  arr?: number;
  dep?: number;
  type: string;
  railway: string;
  direction: string;
}

/** 直通運転 (pt/nt) を、読み込んだ路線の範囲でつないだ 1 本の列車 */
interface Chain {
  id: string;
  timetables: string[];
  number: string;
  origin: string;
  destination: string;
  stops: ChainStop[];
  /** 読み込んでいない路線から直通してくる / 直通していく */
  continuesBefore: boolean;
  continuesAfter: boolean;
}

async function loadChains(railwayIds: Iterable<string>, calendar: Calendar): Promise<Chain[]> {
  const ids = [...new Set(railwayIds)].filter(hasTimetable);
  const timetables = (await Promise.all(ids.map(loadTimetables)))
    .flatMap((t) => t ?? [])
    .filter((tt) => calendarOf(tt) === calendar);
  const byId = new Map(timetables.map((tt) => [tt.id, tt]));
  const loaded = (refs?: string[]) => refs?.find((id) => byId.has(id));

  const chains: Chain[] = [];
  for (const head of timetables) {
    if (loaded(head.pt)) continue;
    const parts: Timetable[] = [];
    for (let tt: Timetable | undefined = head; tt; tt = byId.get(loaded(tt.nt) ?? "")) parts.push(tt);

    const stops: ChainStop[] = [];
    for (const tt of parts) {
      for (const e of tt.tt) {
        const stop: ChainStop = {
          station: e.s,
          group: transferGroupOf(e.s),
          arr: e.a ? parseTime(e.a) : undefined,
          dep: e.d ? parseTime(e.d) : undefined,
          type: tt.y,
          railway: tt.r,
          direction: tt.d,
        };
        const last = stops.at(-1);
        if (last?.group === stop.group) {
          // 路線の境界駅: 前の路線の着と次の路線の発をまとめる
          last.dep = stop.dep;
          last.type = stop.type;
          last.railway = stop.railway;
          last.direction = stop.direction;
        } else {
          stops.push(stop);
        }
      }
    }
    const tail = parts.at(-1)!;
    chains.push({
      id: head.id,
      timetables: parts.map((tt) => tt.id),
      number: parts
        .map((tt) => tt.n)
        .filter((n, i, a) => a.indexOf(n) === i)
        .join("/"),
      origin: stationName(head.os?.[0] ?? head.tt[0].s),
      destination: stationName(tail.ds?.[0] ?? tail.tt.at(-1)!.s),
      stops,
      continuesBefore: !!head.pt?.length,
      continuesAfter: !!tail.nt?.length,
    });
  }
  return chains;
}

/** 乗換グループのキー → 行。環状線の起点のように、1 つの駅が複数の行にあることがある */
type RowsOfGroup = Map<string, number[]>;

function rowsOfGroup(rows: Row[]): RowsOfGroup {
  const m: RowsOfGroup = new Map();
  rows.forEach((r, i) => m.set(r.transferKey, [...(m.get(r.transferKey) ?? []), i]));
  return m;
}

/** 描画できる駅間のうち、行が最も近い組 */
function nearestPair(a: number[], b: number[], from: ChainStop, canStep: (s: ChainStop, a: number, b: number) => boolean) {
  let best: [number, number] | undefined;
  let distance = Infinity;
  for (const x of a) for (const y of b) {
    const d = Math.abs(x - y);
    if (d < distance && canStep(from, x, y)) {
      best = [x, y];
      distance = d;
    }
  }
  return best;
}

/**
 * 列車を図の行に載せる。行のない駅で区切り、2 駅以上続く部分を列車として描く。
 * canStep で描かないとした駅間でも区切る。
 * 駅が複数の行にあるときは、前後の駅に近い行を使う。着いた行と次へ出る行が違えば
 * (環状線で図の下端の起点に着き、上端の起点から出るなど)、そこで区切って描き継ぐ。
 */
function placeChains(
  chains: Chain[],
  rowOfGroup: RowsOfGroup,
  canStep: (from: ChainStop, fromRow: number, toRow: number) => boolean = () => true,
) {
  const trains: Train[] = [];
  for (const c of chains) {
    let run: Stop[] = [];
    let runStart = 0;
    const flush = (endIndex: number) => {
      if (run.length >= 2) {
        trains.push({
          id: `${c.id}#${runStart}`,
          chain: c.id,
          timetables: c.timetables,
          number: c.number,
          origin: c.origin,
          destination: c.destination,
          stops: run,
          start: runStart === 0 && !c.continuesBefore ? "terminal" : "through",
          end: endIndex === c.stops.length - 1 && !c.continuesAfter ? "terminal" : "through",
        });
      }
      run = [];
    };
    const stop = (s: ChainStop, row: number): Stop => ({
      row,
      arr: s.arr,
      dep: s.dep,
      type: s.type,
      railway: s.railway,
      direction: s.direction,
      lane: 0,
    });
    for (let i = 0; i + 1 < c.stops.length; i++) {
      const [s, next] = [c.stops[i], c.stops[i + 1]];
      const a = rowOfGroup.get(s.group);
      const b = rowOfGroup.get(next.group);
      const pair = a && b && nearestPair(a, b, s, canStep);
      if (!pair) {
        flush(i);
        continue;
      }
      if (run.at(-1)?.row !== pair[0]) {
        flush(i);
        runStart = i;
        run.push(stop(s, pair[0]));
      }
      run.push(stop(next, pair[1]));
    }
    flush(c.stops.length - 1);
  }
  assignLanes(trains);
  return trains;
}

/** 乗換グループの駅を発車する列車 (前処理した発車一覧)。同じ一覧を何度も取りにいかないよう覚えておく */
const departureFiles = new Map<string, Promise<DepartureRecord[]>>();
function loadDepartures(calendar: Calendar, groupKey: string): Promise<DepartureRecord[]> {
  const url = import.meta.env.BASE_URL + departuresPath(calendar, encodeURIComponent(groupKey));
  let p = departureFiles.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json();
    });
    departureFiles.set(url, p);
  }
  return p;
}

/** 図の行の駅を発車する、図に描かない路線 (drawn 以外) の列車 */
async function collectDepartures(
  calendar: Calendar,
  rowOfGroup: RowsOfGroup,
  drawn: Set<string>,
): Promise<Departure[]> {
  const lists = await Promise.all(
    [...rowOfGroup].map(async ([key, rows]) =>
      (await loadDepartures(calendar, key))
        .filter(([, railway]) => !drawn.has(railway))
        .map(([time, railway, type, direction, destination, timetables]): Departure => ({
          row: rows[0],
          time,
          timetables,
          railway,
          type,
          destination: stationName(destination),
          direction,
        })),
    ),
  );
  return lists.flat();
}

// ---- 路線図 ----

/** 直通する路線の列を、境界駅でつながる向きにそろえた駅の並び */
export function chainStations(railwayIds: string[]): string[] {
  const lists = railwayIds.map((id) => getRailway(id).stations);
  const out: string[] = [];
  lists.forEach((list, i) => {
    const forward = () => {
      if (i === 0) {
        // 次の路線とつながる端を下にする
        const next = lists[i + 1];
        if (!next) return true;
        const g = new Set([next[0], next.at(-1)!].map(transferGroupOf));
        return g.has(transferGroupOf(list.at(-1)!));
      }
      return transferGroupOf(list[0]) === transferGroupOf(out.at(-1)!);
    };
    const ordered = forward() ? list : [...list].reverse();
    if (i > 0 && transferGroupOf(ordered[0]) !== transferGroupOf(out.at(-1)!)) {
      throw new Error(`${railwayName(railwayIds[i - 1])} と ${railwayName(railwayIds[i])} がつながっていません`);
    }
    out.push(...ordered);
  });
  return out;
}

export async function buildLineDiagram(railwayIds: string[], calendar: Calendar): Promise<Diagram> {
  const main = new Set(railwayIds);
  const rows: Row[] = [];
  for (const id of chainStations(railwayIds)) {
    const key = transferGroupOf(id);
    const last = rows.at(-1);
    if (last?.transferKey === key) {
      // 路線の境界駅 (目黒など) は 1 行にまとめる
      last.stationIds.push(id);
      continue;
    }
    const km = last ? last.km + Math.max(MIN_GAP_KM, distanceKm(last.stationIds[0], id)) : 0;
    rows.push({ stationIds: [id], name: stationName(id), km, transferKey: key, transfers: [] });
  }
  setTransfers(rows, main);
  const rowOfGroup = rowsOfGroup(rows);

  // 図には主路線の列車だけを描く。行のある駅を通る他の路線は、乗換先の一覧を出すときに駅ごとの発車一覧を読む
  const trains = placeChains(await loadChains(main, calendar), rowOfGroup);
  let departures: Promise<Departure[]> | undefined;
  return {
    id: `line:${railwayIds.join("_")}`,
    kind: "line",
    title: railwayIds.map(railwayName).join("・"),
    rows,
    trains,
    departures: () => (departures ??= collectDepartures(calendar, rowOfGroup, main)),
    main,
  };
}

/**
 * 隣り合う 2 駅がどちらも図の行の駅と同一駅扱い (線路や駅を共用する) の区間。路線 → その区間の行。
 * 2 駅の行が離れていれば (間に別の路線だけの駅がある)、間の行も含める
 */
function sharedSections(rows: Row[], railwayIds: Iterable<string>): Map<string, Set<number>> {
  const rowsOf = new Map<string, number[]>();
  rows.forEach((r, i) => {
    for (const key of new Set(r.stationIds.map(sameStationOf))) rowsOf.set(key, [...(rowsOf.get(key) ?? []), i]);
  });
  const out = new Map<string, Set<number>>();
  for (const id of railwayIds) {
    const list = getRailway(id).stations.map((s) => rowsOf.get(sameStationOf(s)) ?? []);
    const set = new Set<number>();
    list.forEach((here, k) => {
      for (const a of list[k - 1] ?? []) {
        for (const b of here) {
          if (a === b) continue;
          for (let r = Math.min(a, b); r <= Math.max(a, b); r++) set.add(r);
        }
      }
    });
    if (set.size) out.set(id, set);
  }
  return out;
}

// ---- 区間図 ----

export interface Leg {
  /** 乗換グループのキー */
  from: string;
  to: string;
  /** 通ってよい路線。指定がなければ制限しない */
  railways?: string[];
  /**
   * 列車の方向 (rail-directions.json の ID)。その方向を持つ路線を走る間だけ制限する。
   * 環状線の遠回りなど、最短でない向きを選ぶために使う
   */
  directions?: string[];
}

/** 最短の経路に比べてこれ以上長い経路 (環状線の反対回りなど) は描かない。方向を指定すれば、指定した向きの中で比べる */
const MAX_DETOUR = 1.5;

/**
 * 1 区間 (A → B) の駅の並び (A を 0 km とする) と、そこを走らせる路線。
 * A に停車した後 B に停車する列車の経路 (通過駅を含む) を集め、経路が分かれていれば
 * 経路ごとの進み具合 (A を 0、B を 1) の平均で駅を並べる。
 */
function layoutLeg(leg: Leg, chains: Chain[]): { rows: Row[]; railways: Set<string> } {
  const allowed = leg.railways && new Set(leg.railways);
  const directions = leg.directions && new Set(leg.directions);
  /** 指定した方向のどれかを持つ路線では、その方向に走ること */
  const directionOk = (s: ChainStop) => {
    if (!directions) return true;
    const r = railwayById.get(s.railway);
    const constrained = [r?.ascending, r?.descending].some((d) => d && directions.has(d));
    return !constrained || directions.has(s.direction);
  };
  const pieces: { stops: ChainStop[]; route: string[] }[] = [];
  for (const chain of chains) {
    const i = chain.stops.findIndex((s) => s.group === leg.from && s.dep !== undefined);
    if (i < 0) continue;
    const j = chain.stops.findIndex((s, k) => k > i && s.group === leg.to);
    if (j < 0) continue;
    const stops = chain.stops.slice(i, j + 1);
    if (allowed && stops.slice(0, -1).some((s) => !allowed.has(s.railway))) continue;
    if (!stops.slice(0, -1).every(directionOk)) continue;
    pieces.push({ stops, route: routeStations(stops) });
  }
  if (pieces.length === 0) throw new Error(`${stationName(leg.from)} → ${stationName(leg.to)} を走る列車がありません`);

  const routes = new Map<string, { stations: Set<string>[]; progress: number[]; km: number }>();
  for (const p of pieces) {
    const key = p.route.map(transferGroupOf).join(">");
    const existing = routes.get(key);
    if (existing) {
      p.route.forEach((id, k) => existing.stations[k].add(id));
      continue;
    }
    const cum = [0];
    for (let k = 1; k < p.route.length; k++) cum.push(cum[k - 1] + distanceKm(p.route[k - 1], p.route[k]));
    const km = cum.at(-1)!;
    routes.set(key, { stations: p.route.map((id) => new Set([id])), progress: cum.map((c) => (km > 0 ? c / km : 0)), km });
  }
  const shortest = Math.min(...[...routes.values()].map((r) => r.km));
  for (const [key, r] of routes) if (r.km > shortest * MAX_DETOUR) routes.delete(key);
  const railways = new Set(
    pieces
      .filter((p) => routes.has(p.route.map(transferGroupOf).join(">")))
      .flatMap((p) => p.stops.slice(0, -1).map((s) => s.railway)),
  );

  // 経路をまたいで同じ駅は 1 行にまとめる
  const meanKm = [...routes.values()].reduce((s, r) => s + r.km, 0) / routes.size;
  const byGroup = new Map<string, { ids: string[]; progress: number[] }>();
  for (const r of routes.values()) {
    r.stations.forEach((ids, k) => {
      const g = transferGroupOf(ids.values().next().value!);
      const e = byGroup.get(g) ?? { ids: [], progress: [] };
      e.ids.push(...ids);
      e.progress.push(r.progress[k]);
      byGroup.set(g, e);
    });
  }
  const rows: Row[] = [...byGroup]
    .map(([key, e]) => {
      const onAll = e.progress.length >= routes.size;
      const names = [...new Set(e.ids.map((id) => stationById.get(id)!.railway))].map(railwayName);
      return {
        stationIds: [...new Set(e.ids)],
        name: stationNames(e.ids),
        note: onAll ? undefined : names.join("・"),
        km: (e.progress.reduce((s, x) => s + x, 0) / e.progress.length) * meanKm,
        transferKey: key,
        transfers: [],
      };
    })
    .sort((a, b) => a.km - b.km);
  return { rows, railways };
}

/**
 * 区間を乗り継ぐ経路の図。A → B → C … の区間を 1 枚につなげ、その向きに進む列車だけを描く。
 * 乗換駅の前後で次の (前の) 区間の路線と並行している駅では、その路線の列車も描く。
 * 乗換駅として書いた駅以外でも乗り換えられることを図から読めるようにするため。
 */
export async function buildSectionDiagram(legs: Leg[], calendar: Calendar): Promise<Diagram> {
  const candidates = legs.flatMap((l) => l.railways ?? [...railwaysAtGroup(l.from), ...railwaysAtGroup(l.to)]);
  const chains0 = await loadChains(candidates, calendar);
  const layouts = legs.map((leg) => layoutLeg(leg, chains0));

  // 区間をつなぐ。乗換駅は前の区間の最後の行と次の区間の最初の行を 1 行にまとめる
  const rows: Row[] = [];
  /** 区間ごとの、最初と最後の行番号 */
  const ranges: [number, number][] = [];
  for (const { rows: legRows } of layouts) {
    const head = rows.pop();
    const offset = head?.km ?? 0;
    const first = rows.length;
    legRows.forEach((r, k) => {
      const row = { ...r, km: r.km + offset };
      if (k === 0 && head) {
        row.stationIds = [...new Set([...head.stationIds, ...r.stationIds])];
        row.name = stationNames(row.stationIds);
      }
      rows.push(row);
    });
    ranges.push([first, rows.length - 1]);
  }
  const rowOfGroup = rowsOfGroup(rows);

  // 行ごとに走らせる路線
  const allowedAt = rows.map(() => new Set<string>());
  layouts.forEach(({ railways }, i) => {
    for (let r = ranges[i][0]; r <= ranges[i][1]; r++) railways.forEach((id) => allowedAt[r].add(id));
  });
  // 乗換駅から前後に、もう一方の区間の路線の駅が続く範囲 (並行区間) に広げる
  const extend = (from: number, step: 1 | -1, until: number, railways: Set<string>) => {
    for (let r = from; step > 0 ? r <= until : r >= until; r += step) {
      const here = railwaysAtGroup(rows[r].transferKey).filter((id) => railways.has(id));
      if (here.length === 0) break;
      here.forEach((id) => allowedAt[r].add(id));
    }
  };
  for (let i = 0; i + 1 < layouts.length; i++) {
    const t = ranges[i][1];
    extend(t - 1, -1, ranges[i][0], layouts[i + 1].railways);
    extend(t + 1, 1, ranges[i + 1][1], layouts[i].railways);
  }
  // 線路や駅を共用する他の路線 (南北線に対する三田線、目黒線に対する東横線など) も、その区間で走らせる。
  // 三田線へ直通する列車を白金台まで描くなど、経路の路線から直通していく先も読み込む必要がある
  const used = new Set(layouts.flatMap((l) => [...l.railways]));
  setTransfers(rows, used);
  const shared = sharedSections(
    rows,
    new Set(rows.flatMap((r) => railwaysAtGroup(r.transferKey)).filter((id) => !used.has(id))),
  );
  for (const [id, rs] of shared) rs.forEach((r) => allowedAt[r].add(id));
  const chains = shared.size ? await loadChains([...candidates, ...shared.keys()], calendar) : chains0;

  // 図の向きに進み、間の行すべてで走らせる路線の区間だけを描く
  const trains = placeChains(chains, rowOfGroup, (s, a, b) => {
    if (b <= a) return false;
    for (let r = a; r <= b; r++) if (!allowedAt[r].has(s.railway)) return false;
    return true;
  });
  const names = [rows[0].name, ...ranges.map(([, end]) => rows[end].name)];
  return {
    kind: "section",
    id: `section:${legs.map((l) => `${l.from}>${l.to}:${l.railways?.join("_") ?? ""}`).join("|")}`,
    title: names.join(" → "),
    rows,
    trains,
    departures: async () => [],
    main: used,
  };
}

/** 各行に、主路線以外で乗り換えられる路線を記す */
function setTransfers(rows: Row[], main: Set<string>) {
  for (const r of rows) r.transfers = railwaysAtGroup(r.transferKey).filter((id) => !main.has(id));
}

/**
 * 停車駅の列を、間の通過駅も含めた駅の並びに広げる。
 * 環状線 (駅の並びの最初と最後が同じ駅) では、隣り合う停車駅の間を短い向きで結ぶ。
 * 起点の駅 (山手線の大崎など) をまたぐこともある
 */
function routeStations(stops: ChainStop[]): string[] {
  const out = [stops[0].station];
  for (let k = 0; k + 1 < stops.length; k++) {
    const list = railwayById.get(stops[k].railway)?.stations ?? [];
    const groups = list.map(transferGroupOf);
    const i = groups.indexOf(stops[k].group);
    const j = groups.indexOf(stops[k + 1].group);
    if (i < 0 || j < 0) {
      out.push(stops[k + 1].station);
      continue;
    }
    const between = i < j ? list.slice(i + 1, j + 1) : list.slice(j, i).reverse();
    const n = list.length - 1;
    if (n > 1 && groups[0] === groups[n] && between.length > n / 2) {
      // 反対の向きに、起点をまたいで回る (最後の要素は起点と同じ駅なので除いた円環で数える)
      const step = i < j ? -1 : 1;
      const around: string[] = [];
      for (let x = i; x !== j;) {
        x = (x + step + n) % n;
        around.push(list[x]);
      }
      out.push(...around);
    } else {
      out.push(...between);
    }
  }
  return out;
}

/**
 * 同じ駅で停車時間 (着〜発) が重なる、または接する列車を別の段に振り分ける。
 * 停車しない通過・すれ違いは交差として見分けられるので対象外だが、
 * 列車の端 (始発・終着) は別の列車の線とつながって見えるので含める。
 */
function assignLanes(trains: Train[]) {
  const byRow = new Map<number, Stop[]>();
  for (const t of trains) {
    t.stops.forEach((s, i) => {
      if (depOf(s) === arrOf(s) && i !== 0 && i !== t.stops.length - 1) return;
      const list = byRow.get(s.row) ?? [];
      list.push(s);
      byRow.set(s.row, list);
    });
  }
  for (const stops of byRow.values()) {
    stops.sort((a, b) => arrOf(a) - arrOf(b) || depOf(a) - depOf(b));
    /** 段ごとの、最後に置いた停車の発時刻 */
    const laneEnds: number[] = [];
    for (const s of stops) {
      // 同じ分に発着が接するものも重ねない
      let lane = laneEnds.findIndex((end) => end < arrOf(s));
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = depOf(s);
      s.lane = lane;
    }
  }
}

// ---- 乗換先 ----

export interface Connection {
  /** 乗り換え元の停車 */
  from: Stop;
  diagram: Diagram;
  row: number;
  lane: number;
  time: number;
  type: string;
  railway: string;
  direction: string;
  destination: string;
  /** 図中の印で、文字を下側に置く */
  below: boolean;
  /** 図に描いている列車なら、その列車 */
  train?: Train;
}

/** train が stop より先で other より遅れて着く駅があるか (= other の方が先に着く) */
function overtakenAfter(train: Train, stop: Stop, other: Train) {
  const otherAt = new Map(other.stops.map((s) => [s.row, s]));
  return train.stops.slice(train.stops.indexOf(stop) + 1).some((s) => {
    const o = otherAt.get(s.row);
    return o !== undefined && arrOf(o) < arrOf(s);
  });
}

/** 一覧に挙げる乗換先の数 (停車駅ごと、路線・方向ごと) */
const CONNECTIONS_PER_LINE = 2;

/**
 * 列車 train の各停車駅で、着いた後に同じ駅 (乗換可能な駅を含む) を発車する列車を、
 * 路線・方向ごとに早いものから CONNECTIONS_PER_LINE 本ずつ挙げる。
 * 図に描いている列車は、上下が逆向き (列車が来た方へ戻る) のものを除く。
 * 同じ図の主路線どうしでは、先着するもの (待ち合わせ・追い越し) だけを対象にする。
 */
export function findConnections(diagram: Diagram, train: Train, departures: Departure[]): Connection[] {
  const result: Connection[] = [];
  const keyOf = (row: number) => diagram.rows[row].transferKey;
  train.stops.forEach((from, index) => {
    // 時刻表には発時刻しか書かれていない停車も多いので、着時刻は発時刻で代える。始発駅では乗り換えない
    if (index === 0) return;
    const arr = arrOf(from);
    const key = keyOf(from.row);
    const prev = train.stops[index - 1];
    const following = train.stops[index + 1];
    const fromMain = diagram.main.has(prev?.railway ?? from.railway);
    const trainDown = following ? following.row > from.row : prev.row < from.row;
    const best = new Map<string, Connection[]>();
    const offer = (k: string, c: Connection) => {
      if (c.time < arr) return;
      const list = [...(best.get(k) ?? []), c].sort((a, b) => a.time - b.time);
      best.set(k, list.slice(0, CONNECTIONS_PER_LINE));
    };
    for (const other of diagram.trains) {
      if (other.chain === train.chain) continue;
      const i = other.stops.findIndex((s) => keyOf(s.row) === key);
      const to = other.stops[i];
      const next = other.stops[i + 1];
      if (!to || !next || to.dep === undefined) continue;
      const down = next.row > to.row;
      if (down !== trainDown) continue;
      const sameLine = fromMain && diagram.main.has(to.railway);
      if (sameLine && !overtakenAfter(train, from, other)) continue;
      offer(sameLine ? "same" : `${to.railway}|${to.direction}`, {
        from,
        diagram,
        row: to.row,
        lane: to.lane,
        time: to.dep,
        type: to.type,
        railway: to.railway,
        direction: to.direction,
        destination: other.destination,
        below: down,
        train: other,
      });
    }
    for (const d of departures) {
      if (keyOf(d.row) !== key || d.timetables.some((id) => train.timetables.includes(id))) continue;
      offer(`${d.railway}|${d.direction}`, {
        from,
        diagram,
        row: d.row,
        lane: 0,
        time: d.time,
        type: d.type,
        railway: d.railway,
        direction: d.direction,
        destination: d.destination,
        below: false,
      });
    }
    result.push(...[...best.values()].flat());
  });
  return result.sort((a, b) => a.time - b.time);
}
