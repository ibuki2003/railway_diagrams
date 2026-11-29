// 現在地 (緯度経度と誤差) を、図の駅 (行) または駅間 (隣り合う 2 行) に対応させる。

import { useEffect, useState } from "react";
import type { Diagram } from "./model";
import { stationById } from "./mt3d";

export interface Position {
  lng: number;
  lat: number;
  /** 誤差の半径 (m) */
  accuracy: number;
}

/** 図の上の現在地。駅は [行, 行]、駅間は [上の行, 下の行] */
export interface Here {
  spans: [number, number][];
  /** 誤差の円内に駅も駅間もなく、最も近いものを挙げている */
  nearest: boolean;
}

/**
 * 図の駅間。列車が続けて停車する 2 行の組のうち、間に停車する駅を挟んで行ける組 (通過運転の区間) を除く。
 * 行の並びで隣り合う組とせずに列車から求めるのは、区間図で別の経路の駅が間に並ぶことがあるため
 */
function segments(diagram: Diagram): [number, number][] {
  const pairs = new Set<string>();
  for (const t of diagram.trains) {
    for (let i = 0; i + 1 < t.stops.length; i++) {
      const [a, b] = [t.stops[i].row, t.stops[i + 1].row].sort((x, y) => x - y);
      if (a !== b) pairs.add(`${a},${b}`);
    }
  }
  const list = [...pairs].map((k) => k.split(",").map(Number) as [number, number]);
  const next = new Map<number, number[]>();
  for (const [a, b] of list) next.set(a, [...(next.get(a) ?? []), b]);
  /** a から b まで、a と b の間の行だけを経て行けるか (直接の組は使わない) */
  const viaStops = (a: number, b: number) => {
    const stack = (next.get(a) ?? []).filter((c) => c < b);
    const seen = new Set(stack);
    while (stack.length) {
      const c = stack.pop()!;
      for (const d of next.get(c) ?? []) {
        if (d === b) return true;
        if (d < b && !seen.has(d)) (seen.add(d), stack.push(d));
      }
    }
    return false;
  };
  return list.filter(([a, b]) => !viaStops(a, b));
}

/** 現在地のまわりを平面とみなした座標 (km) */
function planar(origin: Position) {
  const rad = Math.PI / 180;
  const R = 6371;
  return (lng: number, lat: number) => ({
    x: (lng - origin.lng) * rad * Math.cos(origin.lat * rad) * R,
    y: (lat - origin.lat) * rad * R,
  });
}

/** 原点から線分 pq までの距離 */
function distanceToSegment(p: { x: number; y: number }, q: { x: number; y: number }) {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.min(1, Math.max(0, -(p.x * dx + p.y * dy) / len2)) : 0;
  return Math.hypot(p.x + t * dx, p.y + t * dy);
}

export function locate(diagram: Diagram, pos: Position): Here {
  const toXY = planar(pos);
  const rowXY = diagram.rows.map((r) => {
    const [lng, lat] = stationById.get(r.stationIds[0])!.coord;
    return toXY(lng, lat);
  });
  const candidates: { span: [number, number]; km: number }[] = [
    ...rowXY.map((p, i) => ({ span: [i, i] as [number, number], km: Math.hypot(p.x, p.y) })),
    ...segments(diagram).map(([a, b]) => ({
      span: [a, b] as [number, number],
      km: distanceToSegment(rowXY[a], rowXY[b]),
    })),
  ];
  const within = (km: number) => km * 1000 <= pos.accuracy;
  const stationInside = rowXY.map((p) => within(Math.hypot(p.x, p.y)));
  // 片方の端の駅だけが円内なら、その駅で代表して駅間は挙げない (駅にいるときに前後の駅間まで光らないように)
  const inside = candidates.filter(
    ({ span: [a, b], km }) => within(km) && (a === b || stationInside[a] === stationInside[b]),
  );
  if (inside.length) return { spans: inside.map((c) => c.span), nearest: false };
  const best = candidates.reduce<(typeof candidates)[number] | undefined>(
    (m, c) => (!m || c.km < m.km ? c : m),
    undefined,
  );
  return { spans: best ? [best.span] : [], nearest: true };
}

export type LocationState =
  | { status: "off" }
  | { status: "waiting" }
  | { status: "ok"; position: Position }
  | { status: "error"; message: string };

/** 有効にしている間、現在地を追い続ける (最初の取得で権限を求める) */
export function useLocation(enabled: boolean): LocationState {
  const [state, setState] = useState<LocationState>({ status: "off" });
  useEffect(() => {
    if (!enabled) {
      setState({ status: "off" });
      return;
    }
    if (!navigator.geolocation) {
      setState({ status: "error", message: "この環境では現在地を取得できません (https で開く必要があります)" });
      return;
    }
    setState({ status: "waiting" });
    const id = navigator.geolocation.watchPosition(
      (p) =>
        setState({
          status: "ok",
          position: { lng: p.coords.longitude, lat: p.coords.latitude, accuracy: p.coords.accuracy },
        }),
      (e) => setState({ status: "error", message: e.message || "現在地を取得できませんでした" }),
      { enableHighAccuracy: true },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled]);
  return state;
}
