// ページの指定 (URL のクエリ) の解釈。
//
//   ?line=南北_目黒            路線図。直通する路線を上から順に "_" でつなぐ
//   ?path=永田町-市ケ谷         区間図。駅を "-" でつなぐ。3 駅以上なら乗り継ぐ経路を 1 枚に描く
//   ?path=永田町_南北-市ケ谷    駅の後ろに "_路線" を付けると、そこから次の駅までに通る路線を限定する
//   ?path=品川_山手_外回り-大崎  "_方向" (上り・内回り・渋谷方面など) を付けると、列車の方向を限定する。
//                              環状線の遠回りを描くときに使う
//
// 駅・路線は日本語名・英語名・ID のどれでも書ける。路線名の末尾の「線」「 Line」は省略できる。
// "-" や "_" は URL でエスケープ不要な文字なので、手で書いても機械で組み立ててもそのまま使える。

import type { Leg } from "./model";
import { railDirections, railwayById, railways, stationById, stations, transferGroupOf } from "./mt3d";

export type PageSpec = { kind: "home" } | { kind: "line"; railways: string[] } | { kind: "section"; legs: Leg[] };

const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase();

function index(entries: [string, string][]) {
  const m = new Map<string, Set<string>>();
  for (const [name, id] of entries) {
    const k = normalize(name);
    if (!k) continue;
    m.set(k, (m.get(k) ?? new Set()).add(id));
  }
  return m;
}

const railwayIndex = index(
  railways.flatMap((r): [string, string][] => {
    const names = [r.id, r.title.ja ?? "", r.title.en ?? ""];
    return [...names, ...names.map((n) => n.replace(/(線| Line)$/, ""))].map((n) => [n, r.id]);
  }),
);

/** 名前 → 乗換グループのキー */
const stationIndex = index(
  stations.flatMap((s): [string, string][] =>
    [s.id, s.title.ja ?? "", s.title.en ?? ""].map((n) => [n, transferGroupOf(s.id)]),
  ),
);

const directionIndex = index(
  railDirections.flatMap((d): [string, string][] => [d.id, d.title.ja ?? "", d.title.en ?? ""].map((n) => [n, d.id])),
);

/** 方向の対 (上り ↔ 下り、外回り ↔ 内回りなど)。路線の駅順の 2 方向から集める */
const oppositeDirection = new Map(
  railways.flatMap((r) =>
    r.ascending && r.descending
      ? [
          [r.ascending, r.descending],
          [r.descending, r.ascending],
        ]
      : [],
  ),
);

const lookupRailways = (name: string) => [...(railwayIndex.get(normalize(name)) ?? [])];

function lookupStation(name: string, railwayIds?: string[]): string | undefined {
  let groups = [...(stationIndex.get(normalize(name)) ?? [])];
  if (groups.length > 1 && railwayIds) {
    // 同名の駅は、指定した路線の駅に絞る
    groups = groups.filter((g) => stations.some((s) => transferGroupOf(s.id) === g && railwayIds.includes(s.railway)));
  }
  if (groups.length > 1) {
    throw new Error(`駅「${name}」が複数あります。ID で指定してください: ${groups.join(", ")}`);
  }
  return groups[0];
}

/** 駅名 (日本語・英語) → その名前の乗換グループのキー */
export const stationGroupsByName = (name: string) => [...(stationIndex.get(normalize(name)) ?? [])];

function directionToken(id: string) {
  const name = railDirections.find((d) => d.id === id)?.title.ja ?? "";
  return name && directionIndex.get(normalize(name))?.size === 1 ? name : id;
}

/** 日本語名で書けるなら日本語名 (路線は末尾の「線」を省く)、同じ名前が他にもあれば ID で書く */
function railwayToken(id: string) {
  const name = (railwayById.get(id)?.title.ja ?? "").replace(/線$/, "");
  return name && lookupRailways(name).length === 1 ? name : id;
}
function stationToken(group: string) {
  const name = stationById.get(group)?.title.ja ?? "";
  return name && stationGroupsByName(name).length === 1 ? name : group;
}

export const formatLine = (railwayIds: string[]) => `?line=${railwayIds.map(railwayToken).join("_")}`;

interface Waypoint {
  group: string;
  /** ここから次の点までに通る路線・列車の方向 */
  railways?: string[];
  directions?: string[];
}

/** 経路を ?path= の指定にする */
export const formatPath = (points: Waypoint[]) =>
  `?path=${points
    .map((p) =>
      [
        stationToken(p.group),
        ...(p.railways ?? []).map(railwayToken),
        ...(p.directions ?? []).map(directionToken),
      ].join("_"),
    )
    .join("-")}`;

/** 区間図を逆向き (到着駅から出発駅へ) に見る指定 */
export function reversedPath(legs: Leg[]): string {
  const back = [...legs].reverse();
  return formatPath([
    ...back.map((l) => ({
      group: l.to,
      railways: l.railways,
      directions: l.directions?.map((d) => oppositeDirection.get(d) ?? d),
    })),
    { group: legs[0].from },
  ]);
}

export function parseSpec(params: URLSearchParams): PageSpec {
  const line = params.get("line");
  if (line) return { kind: "line", railways: line.split("_").map(parseSingleRailway) };
  const path = params.get("path");
  if (path) return { kind: "section", legs: parsePath(path) };
  return { kind: "home" };
}

function parseSingleRailway(name: string): string {
  const ids = lookupRailways(name);
  if (ids.length === 0) throw new Error(`路線「${name}」が見つかりません`);
  if (ids.length > 1) throw new Error(`路線「${name}」が複数あります。ID で指定してください: ${ids.join(", ")}`);
  return ids[0];
}

/** 名前に "-" を含む ID や英語名もあるので、区切りの "-" は読めるところまで貪欲に結合して解釈する */
function parsePath(path: string): Leg[] {
  const parts = path.split("-");
  const points: Waypoint[] = [];
  for (let i = 0; i < parts.length;) {
    let found: [Waypoint, number] | undefined;
    for (let k = parts.length; k > i && !found; k--) {
      const w = parseWaypoint(parts.slice(i, k).join("-"));
      if (w) found = [w, k];
    }
    if (!found) throw new Error(`「${parts[i]}」を駅として解釈できません`);
    points.push(found[0]);
    i = found[1];
  }
  if (points.length < 2) throw new Error("駅を 2 つ以上、- でつないで指定してください");
  if (points.at(-1)!.railways) throw new Error("最後の駅には路線を指定できません");
  if (points.at(-1)!.directions) throw new Error("最後の駅には方向を指定できません");
  return points
    .slice(0, -1)
    .map((p, i) => ({ from: p.group, to: points[i + 1].group, railways: p.railways, directions: p.directions }));
}

/** "駅_路線_方向"。路線と方向はいくつでも、どの順でも書ける。解釈できない名前があれば undefined */
function parseWaypoint(token: string): Waypoint | undefined {
  const [station, ...names] = token.split("_");
  const railwayIds: string[] = [];
  const directions: string[] = [];
  for (const name of names) {
    // 同名の路線 (系統の区間ごとに分かれたもの) はすべて通ってよい
    const rs = lookupRailways(name);
    const ds = [...(directionIndex.get(normalize(name)) ?? [])];
    if (rs.length) railwayIds.push(...rs);
    else if (ds.length) directions.push(...ds);
    else return undefined;
  }
  const group = lookupStation(station, railwayIds.length ? railwayIds : undefined);
  return group
    ? {
        group,
        railways: railwayIds.length ? railwayIds : undefined,
        directions: directions.length ? directions : undefined,
      }
    : undefined;
}
