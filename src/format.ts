import { type Stop, type Train, railwayName } from "./model";
import { railDirectionById, railwayById, titleOf, trainTypeById } from "./mt3d";

export const formatTime = (m: number) => {
  const h = Math.floor(m / 60) % 24;
  return `${h}:${String(Math.round(m % 60)).padStart(2, "0")}`;
};

export const typeName = (typeId: string) => {
  const t = trainTypeById.get(typeId);
  return t ? titleOf(t.title) : typeId;
};

/** 列車の方向 (「上り」「内回り」「渋谷方面」など) */
export const directionName = (directionId: string) => {
  const d = railDirectionById.get(directionId);
  return d ? titleOf(d.title) : directionId;
};

const SHORT_TYPE_NAMES: Record<string, string> = {
  各駅停車: "各停",
  通勤特急: "通特",
  Fライナー: "F",
  Sトレイン: "S",
};

/** 図中に添える短い種別名 */
export const shortTypeName = (typeId: string) => {
  const name = typeName(typeId);
  return SHORT_TYPE_NAMES[name] ?? name;
};

/** 種別ID → 線の色。未定義の種別は路線データの色、それもなければ灰色 */
const trainTypeColors: Record<string, string> = {
  "Tokyu.Local": "#4a5a70",
  "TokyoMetro.Local": "#4a5a70",
  "Toei.Local": "#4a5a70",
  "Tokyu.Express": "#e0301e",
  "TokyoMetro.Express": "#e0301e",
  "Toei.Express": "#e0301e",
  "Tokyu.CommuterLimitedExpress": "#9b3fc4",
  "Tokyu.LimitedExpress": "#f08c00",
  "Tokyu.F-Liner": "#d6337a",
  "Tokyu.S-TRAIN": "#1f9e5a",
};

export function typeColor(typeId: string): string {
  if (trainTypeColors[typeId]) return trainTypeColors[typeId];
  // いずれかの路線データで定義された色
  for (const r of railwayById.values()) {
    const c = r.trainTypes?.find((t) => t.id === typeId)?.color;
    if (c) return c;
  }
  return "#888";
}

export const trainTitle = (train: Train) => `${typeName(train.stops[0].type)} ${train.destination}行`;

/** 乗車区間を走る路線。降車駅から先の路線は含めない */
export function rideRailwayNames(stops: Stop[], board = 0, alight = stops.length - 1) {
  const railways = new Set(stops.slice(board, alight).map((s) => s.railway));
  return [...railways].map(railwayName).join(" → ");
}
