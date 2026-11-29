// mini-tokyo-3d のデータ形式の型と、それを解釈する純粋な関数。
// ブラウザ (mt3d.ts) とビルド時の前処理 (plugins/departures.ts) の両方から使う。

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
export const calendars: Calendar[] = ["Weekday", "SaturdayHoliday"];

export const calendarOf = (tt: Timetable): Calendar => tt.id.slice(tt.id.lastIndexOf(".") + 1) as Calendar;

/** "HH:MM" → 分。始発前 (03:00 未満) は前日の続きとして 24 時以降に置く */
export function parseTime(s: string): number {
  const m = Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  return m < 180 ? m + 1440 : m;
}

/** 路線ID → train-timetables/ 内の時刻表ファイル名 (例: "JR-East.Yamanote" → "jreast-yamanote.json") */
export const timetableFileName = (railwayId: string) =>
  `${railwayId.toLowerCase().replace(/-/g, "").replace(/\./g, "-")}.json`;

/** station-groups.json から、駅ID → 乗換グループのキー (乗換可能な駅同士で同じ値) を引く関数を作る */
export function groupIndex(stationGroups: string[][][]) {
  const m = new Map<string, string>();
  for (const group of stationGroups) {
    const key = group[0][0];
    for (const sub of group) for (const id of sub) m.set(id, key);
  }
  return (stationId: string) => m.get(stationId) ?? stationId;
}

// ---- 前処理した発車一覧 (plugins/departures.ts が作る) ----

/** 発車一覧のファイルのパス (配信のルートから)。乗換グループごと・曜日ごとに 1 ファイル */
export const departuresPath = (calendar: Calendar, groupKey: string) => `departures/${calendar}/${groupKey}.json`;

/**
 * 乗換グループの駅を発車する列車 1 本分。直通運転は全路線でつないだうえで、
 * 行先はつないだ列車の終着駅にする。
 * timetables は発車する路線の時刻表 ID と、路線の境界駅ならその直前の路線の時刻表 ID
 * (同じ駅に着いた列車が直通していくものかを見分けるため)
 */
export type DepartureRecord = [
  time: number,
  railway: string,
  type: string,
  direction: string,
  destination: string,
  timetables: string[],
];
