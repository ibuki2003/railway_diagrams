// 路線の直通先。路線の時刻表の直通前後 (pt/nt) の列車 ID から、直通する路線と本数を数える。
// 列車 ID は "事業者.路線.列車番号.曜日" の形なので、相手の時刻表を読まなくても路線が分かる。

import { loadTimetables, railwayById, transferGroupOf } from "./mt3d";

export interface ThroughPartner {
  railway: string;
  /** 直通する列車の本数 (平日・土休日の合計) */
  count: number;
}

const railwayOfTrain = (trainId: string) => trainId.split(".").slice(0, 2).join(".");

const cache = new Map<string, Promise<{ railway: string; group: string }[]>>();

/** 路線の列車が直通する先 (または直通してくる元) の路線と、つながる駅 (乗換グループ) を列車ごとに挙げる */
function throughLinks(railwayId: string) {
  let p = cache.get(railwayId);
  if (!p) {
    p = loadTimetables(railwayId).then((tts) =>
      (tts ?? []).flatMap((tt) => [
        ...(tt.pt ?? []).map((id) => ({ railway: railwayOfTrain(id), group: transferGroupOf(tt.tt[0].s) })),
        ...(tt.nt ?? []).map((id) => ({ railway: railwayOfTrain(id), group: transferGroupOf(tt.tt.at(-1)!.s) })),
      ]),
    );
    cache.set(railwayId, p);
  }
  return p;
}

/**
 * railwayId の駅 groupKey で直通する路線を、本数の多い順に挙げる。
 * 路線図は路線を端どうしでつなぐので、groupKey を端に持つ路線だけを対象にする
 */
export async function throughPartners(railwayId: string, groupKey: string): Promise<ThroughPartner[]> {
  const counts = new Map<string, number>();
  for (const l of await throughLinks(railwayId)) {
    if (l.group !== groupKey || l.railway === railwayId) continue;
    const st = railwayById.get(l.railway)?.stations;
    if (!st || ![st[0], st.at(-1)!].some((s) => transferGroupOf(s) === groupKey)) continue;
    counts.set(l.railway, (counts.get(l.railway) ?? 0) + 1);
  }
  return [...counts].map(([railway, count]) => ({ railway, count })).sort((a, b) => b.count - a.count);
}
