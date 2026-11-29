// 区間図を開くための経路探索。時刻表は使わず、路線の駅の並びと駅の座標だけで探す。
//
// 経路の長さは、乗った区間の駅間の直線距離の合計に、乗換 1 回あたり TRANSFER_KM を足したもの。
// 最短の経路に比べて MAX_ROUTE_DETOUR 倍までの経路を、通る路線の列ごとに 1 つずつ挙げる。
// ただし乗換なしの経路は長さによらず挙げる。それ以外の遠回りの経路は、経由する駅を足して探す。

import { distanceKm } from "./model";
import { railways, transferGroupOf } from "./mt3d";

/** 乗換 1 回を何 km 分の遠回りとみなすか */
const TRANSFER_KM = 3;
/** 最短の経路の何倍までを候補にするか */
const MAX_ROUTE_DETOUR = 1.3;
/** 乗換を 1 回増やすなら、これ以上短くならないと候補にしない */
const MIN_TRANSFER_GAIN_KM = 0.5;
/** 乗る路線の数の上限 (乗換回数 + 1) */
const MAX_RIDES = 4;
/** 候補の数の上限 */
const MAX_ROUTES = 10;

export interface RouteRide {
  railway: string;
  /** 乗る駅・降りる駅 (乗換グループのキー) */
  from: string;
  to: string;
}

export interface Route {
  rides: RouteRide[];
  /** 乗車距離 (km) */
  km: number;
}

interface Line {
  id: string;
  groups: string[];
  /** 起点からの距離 (km) */
  cum: number[];
  /** 起点と終点が同じ駅の環状線 */
  loop: boolean;
}

const lines: Line[] = railways.map((r) => {
  const cum = [0];
  for (let i = 1; i < r.stations.length; i++) cum.push(cum[i - 1] + distanceKm(r.stations[i - 1], r.stations[i]));
  const groups = r.stations.map(transferGroupOf);
  return { id: r.id, groups, cum, loop: groups.length > 2 && groups[0] === groups.at(-1) };
});

/** 乗換グループ → そこに駅がある路線と、路線上の位置 */
const linesAt = (() => {
  const m = new Map<string, { line: Line; index: number }[]>();
  for (const line of lines) {
    line.groups.forEach((g, index) => m.set(g, [...(m.get(g) ?? []), { line, index }]));
  }
  return (g: string) => m.get(g) ?? [];
})();

function rideKm(line: Line, i: number, j: number) {
  const d = Math.abs(line.cum[j] - line.cum[i]);
  return line.loop ? Math.min(d, line.cum.at(-1)! - d) : d;
}

/**
 * 並行する路線どうしの乗換など、長さがこの差に収まる乗換駅の選び方は同等とみなし、
 * 路線の多く集まる駅 (優等列車も止まりやすい) で乗り換える方を選ぶ
 */
const TIE_KM = 0.5;
const hubness = (r: Route) => r.rides.slice(1).reduce((s, x) => s + linesAt(x.from).length, 0);

/** 駅の並びのつながりだけで求めた、乗換を TRANSFER_KM とみなした最短の長さ (Dijkstra) */
function shortest(from: string[], to: Set<string>): number {
  // 状態は (乗換グループ, 乗っている路線)。乗り始めの駅では乗換の費用がかからない
  const dist = new Map<string, number>();
  const queue: [number, string, Line][] = [];
  const push = (d: number, g: string, line: Line) => {
    const key = `${g}|${line.id}`;
    if ((dist.get(key) ?? Infinity) <= d) return;
    dist.set(key, d);
    queue.push([d, g, line]);
  };
  for (const g of from) for (const { line } of linesAt(g)) push(0, g, line);
  while (queue.length) {
    // 状態の数は数千なので、優先度付きキューの代わりに毎回最小を探す
    let k = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[k][0]) k = i;
    const [d, g, line] = queue[k];
    queue[k] = queue.at(-1)!;
    queue.pop();
    if (dist.get(`${g}|${line.id}`)! < d) continue;
    if (to.has(g)) return d;
    for (const { line: l, index } of linesAt(g)) {
      if (l !== line) {
        push(d + TRANSFER_KM, g, l);
        continue;
      }
      const n = l.groups.length;
      for (const j of [index - 1, index + 1]) {
        if (j >= 0 && j < n) push(d + rideKm(l, index, j), l.groups[j], l);
        else if (l.loop) push(d + rideKm(l, index, (j + n - 1) % (n - 1)), l.groups[(j + n - 1) % (n - 1)], l);
      }
    }
  }
  return Infinity;
}

/** from のどれかの駅から to のどれかの駅までの経路の候補 (短い順) */
export function searchRoutes(from: string[], to: string[]): Route[] {
  const goal = new Set(to);
  const best = shortest(from, goal);
  if (!isFinite(best)) return [];
  const limit = best * MAX_ROUTE_DETOUR + 0.5;
  const toStraight = (g: string) => Math.min(...to.map((t) => distanceKm(g, t)));

  // 通る路線の列ごとに、最も短いもの
  const found = new Map<string, Route & { cost: number }>();
  const rides: RouteRide[] = [];
  const visit = (g: string, cost: number, km: number, visited: Set<string>) => {
    for (const { line, index } of linesAt(g)) {
      if (rides.some((r) => r.railway === line.id)) continue;
      const boardCost = cost + (rides.length ? TRANSFER_KM : 0);
      line.groups.forEach((h, j) => {
        if (visited.has(h)) return;
        const d = rideKm(line, index, j);
        // 直線距離は残りの長さの下限なので、これで超えるなら先はない
        if (boardCost + d + toStraight(h) > limit) return;
        rides.push({ railway: line.id, from: g, to: h });
        if (goal.has(h)) {
          const key = rides.map((r) => r.railway).join(">");
          const cur = found.get(key);
          const c = { rides: [...rides], km: km + d, cost: boardCost + d };
          if (!cur || c.cost < cur.cost - TIE_KM || (c.cost < cur.cost + TIE_KM && hubness(c) > hubness(cur))) {
            found.set(key, c);
          }
        } else if (rides.length < MAX_RIDES) {
          visit(h, boardCost + d, km + d, new Set(visited).add(h));
        }
        rides.pop();
      });
    }
  };
  for (const g of from) visit(g, 0, 0, new Set([g]));
  // 乗換なしで行ける経路は、長さによらず挙げる (遠回りでも座っていける)
  for (const g of from) {
    for (const { line, index } of linesAt(g)) {
      line.groups.forEach((h, j) => {
        if (!goal.has(h) || j === index) return;
        const d = rideKm(line, index, j);
        const cur = found.get(line.id);
        if (!cur || d < cur.km) found.set(line.id, { rides: [{ railway: line.id, from: g, to: h }], km: d, cost: d });
      });
    }
  }
  // 乗換を増やしてもほとんど短くならない経路 (並行する路線への無駄な乗換など) は除く
  const all = [...found.values()];
  const pointless = (r: Route) =>
    all.some((o) => o.rides.length < r.rides.length && o.km <= r.km + MIN_TRANSFER_GAIN_KM);
  const sorted = all.filter((r) => !pointless(r)).sort((a, b) => a.cost - b.cost);
  const direct = sorted.filter((r) => r.rides.length === 1);
  return [...sorted.filter((r) => r.rides.length > 1).slice(0, Math.max(0, MAX_ROUTES - direct.length)), ...direct]
    .sort((a, b) => a.cost - b.cost)
    .map(({ rides, km }) => ({ rides, km }));
}
