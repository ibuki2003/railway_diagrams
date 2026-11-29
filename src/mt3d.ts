// mini-tokyo-3d のデータ (vendor/mini-tokyo-3d/data/, git submodule) の型と読み込み。
// JSON は上流のものを無変換で置いているので、形式の知識はここに閉じ込める。

export type Lang = "ja" | "en";
export type Title = Partial<Record<Lang, string>>;

export interface Railway {
  id: string;
  title: Title;
  stations: string[];
  color: string;
  /** 駅順で進む方向の名前 (Timetable.d と比べる) */
  ascending?: string;
  /** 駅順と逆に進む方向の名前 */
  descending?: string;
  trainTypes?: { id: string; color?: string; stops: string[] }[];
}

export interface Station {
  id: string;
  railway: string;
  coord: [number, number];
  title: Title;
}

export interface TrainType {
  id: string;
  title: Title;
}

export interface TimetableStop {
  s: string;
  a?: string;
  d?: string;
}

export interface Timetable {
  id: string;
  /** 列車ID (曜日をまたいで共通) */
  t: string;
  r: string;
  /** 列車番号 */
  n: string;
  /** 種別 */
  y: string;
  d: string;
  /** 始発駅・終着駅。直通先の路線の駅のときは省かれることがある */
  os?: string[];
  ds?: string[];
  pt?: string[];
  nt?: string[];
  tt: TimetableStop[];
}

export type Calendar = "Weekday" | "SaturdayHoliday";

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

const timetableFiles = import.meta.glob<Timetable[]>("../vendor/mini-tokyo-3d/data/train-timetables/*.json", {
  import: "default",
});

/** 路線ID → 時刻表ファイルのパス (例: "JR-East.Yamanote" → ".../jreast-yamanote.json") */
const timetablePath = (railwayId: string) =>
  `../vendor/mini-tokyo-3d/data/train-timetables/${railwayId.toLowerCase().replace(/-/g, "").replace(/\./g, "-")}.json`;

/** 時刻表ファイルを置いている路線か */
export const hasTimetable = (railwayId: string) => timetablePath(railwayId) in timetableFiles;

/** 上流に時刻表のない路線は undefined */
export async function loadTimetables(railwayId: string): Promise<Timetable[] | undefined> {
  return timetableFiles[timetablePath(railwayId)]?.();
}

export const calendarOf = (tt: Timetable): Calendar => tt.id.slice(tt.id.lastIndexOf(".") + 1) as Calendar;

/** "HH:MM" → 分。始発前 (03:00 未満) は前日の続きとして 24 時以降に置く */
export function parseTime(s: string): number {
  const m = Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  return m < 180 ? m + 1440 : m;
}

export const titleOf = (t: Title, lang: Lang = "ja") => t[lang] ?? t.en ?? "";

export const railwayById = new Map(railways.map((r) => [r.id, r]));
export const stationById = new Map(stations.map((s) => [s.id, s]));
export const trainTypeById = new Map(trainTypes.map((t) => [t.id, t]));
export const railDirectionById = new Map(railDirections.map((d) => [d.id, d]));

/** 駅ID → 乗換グループのキー (乗換可能な駅同士で同じ値) */
export const transferGroupOf = (() => {
  const m = new Map<string, string>();
  for (const group of stationGroups) {
    const key = group[0][0];
    for (const sub of group) for (const id of sub) m.set(id, key);
  }
  return (stationId: string) => m.get(stationId) ?? stationId;
})();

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
