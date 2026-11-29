// mini-tokyo-3d のデータ (vendor/mini-tokyo-3d/data/, git submodule) の読み込み。
// JSON は上流のものをそのまま読む。形式の知識はここと mt3dFormat.ts に閉じ込める。

export * from "./mt3dFormat";
import {
  type Lang,
  type Railway,
  type Station,
  type Timetable,
  type Title,
  type TrainType,
  groupIndex,
  timetableFileName,
} from "./mt3dFormat";

const pick = <T>(m: Record<string, T>): T => Object.values(m)[0];

// glob + import 指定で読み込むと、巨大な JSON から型推論されない
export const railways = pick(
  import.meta.glob<Railway[]>("../vendor/mini-tokyo-3d/data/railways.json", { eager: true, import: "default" }),
);
// 路線に属さない駅 (路線データの範囲外) もあるので除く
export const stations = pick(
  import.meta.glob<Partial<Station>[]>("../vendor/mini-tokyo-3d/data/stations.json", {
    eager: true,
    import: "default",
  }),
).filter((s): s is Station => !!s.railway);
/** 列車の方向 (Timetable.d) の名前。「上り」「内回り」「渋谷方面」など */
export const railDirections = pick(
  import.meta.glob<{ id: string; title: Title }[]>("../vendor/mini-tokyo-3d/data/rail-directions.json", {
    eager: true,
    import: "default",
  }),
);
/** 乗換駅のグループ。外側が乗換可能な範囲、内側が同一駅扱い */
export const stationGroups = pick(
  import.meta.glob<string[][][]>("../vendor/mini-tokyo-3d/data/station-groups.json", {
    eager: true,
    import: "default",
  }),
);
export const trainTypes = pick(
  import.meta.glob<TrainType[]>("../vendor/mini-tokyo-3d/data/train-types.json", { eager: true, import: "default" }),
);

// 時刻表は大きいので JS のモジュールにせず、そのままのファイルとして出力して fetch で読む
// (JS として束ねると、ビルドで全時刻表を解析するので時間とメモリを食う)
const timetableFiles = import.meta.glob<string>("../vendor/mini-tokyo-3d/data/train-timetables/*.json", {
  query: "?url",
  import: "default",
  eager: true,
});

/** 路線ID → 時刻表ファイルのパス (例: "JR-East.Yamanote" → ".../jreast-yamanote.json") */
const timetablePath = (railwayId: string) =>
  `../vendor/mini-tokyo-3d/data/train-timetables/${timetableFileName(railwayId)}`;

/** 時刻表ファイルを置いている路線か */
export const hasTimetable = (railwayId: string) => timetablePath(railwayId) in timetableFiles;

const loadedTimetables = new Map<string, Promise<Timetable[]>>();

/** 上流に時刻表のない路線は undefined。同じ路線は一度だけ読む */
export async function loadTimetables(railwayId: string): Promise<Timetable[] | undefined> {
  const url = timetableFiles[timetablePath(railwayId)];
  if (!url) return undefined;
  let p = loadedTimetables.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json();
    });
    loadedTimetables.set(url, p);
  }
  return p;
}

export const titleOf = (t: Title, lang: Lang = "ja") => t[lang] ?? t.en ?? "";

export const railwayById = new Map(railways.map((r) => [r.id, r]));
export const stationById = new Map(stations.map((s) => [s.id, s]));
export const trainTypeById = new Map(trainTypes.map((t) => [t.id, t]));
export const railDirectionById = new Map(railDirections.map((d) => [d.id, d]));

/** 駅ID → 乗換グループのキー (乗換可能な駅同士で同じ値) */
export const transferGroupOf = groupIndex(stationGroups);

/** 駅ID → 同一駅扱いの駅同士で同じ値 (乗換グループの内側の配列。線路を共用する駅など) */
export const sameStationOf = (() => {
  const m = new Map<string, string>();
  for (const group of stationGroups) for (const sub of group) for (const id of sub) m.set(id, sub[0]);
  return (stationId: string) => m.get(stationId) ?? stationId;
})();

/** 乗換グループのキー → そのグループに属する駅ID */
export const stationsInGroup = (() => {
  const m = new Map<string, string[]>();
  for (const s of stations) {
    const key = transferGroupOf(s.id);
    m.set(key, [...(m.get(key) ?? []), s.id]);
  }
  return (groupKey: string) => m.get(groupKey) ?? [];
})();

/** 乗換グループに駅を持つ路線 */
export const railwaysAtGroup = (groupKey: string) => [
  ...new Set(stationsInGroup(groupKey).map((id) => stationById.get(id)!.railway)),
];
