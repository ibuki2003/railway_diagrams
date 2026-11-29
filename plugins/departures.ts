// 乗換先の一覧に使う、駅 (乗換グループ) ごと・曜日ごとの発車一覧を mini-tokyo-3d の時刻表から作る Vite プラグイン。
// 路線図で列車を選んだとき、停車駅を通る他路線の時刻表を丸ごと読まずに済ませるためのもの。
// dev サーバーでは要求されたときに作って返し、ビルドでは全駅分を出力する。

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import {
  type Calendar,
  type DepartureRecord,
  type Timetable,
  calendarOf,
  calendars,
  departuresPath,
  groupIndex,
  parseTime,
} from "../src/mt3dFormat";

const DATA_DIR = path.resolve(import.meta.dirname, "../vendor/mini-tokyo-3d/data");

const readJson = <T>(file: string): T => JSON.parse(readFileSync(path.join(DATA_DIR, file), "utf8"));

/** 曜日 → 乗換グループのキー → 発車 */
type Index = Map<Calendar, Map<string, DepartureRecord[]>>;

function buildIndex(): Index {
  const groupOf = groupIndex(readJson<string[][][]>("station-groups.json"));
  const timetables = readdirSync(path.join(DATA_DIR, "train-timetables")).flatMap((f) =>
    readJson<Timetable[]>(`train-timetables/${f}`),
  );
  const byId = new Map(timetables.map((tt) => [tt.id, tt]));
  const known = (refs?: string[]) => refs?.find((id) => byId.has(id));

  const index: Index = new Map(calendars.map((c) => [c, new Map()]));
  for (const head of timetables) {
    if (known(head.pt)) continue;
    // 直通運転を全路線でつなぎ、行先はつないだ列車の終着駅にする
    const parts: Timetable[] = [];
    for (let tt: Timetable | undefined = head; tt; tt = byId.get(known(tt.nt) ?? "")) parts.push(tt);
    const tail = parts.at(-1)!;
    const destination = tail.ds?.[0] ?? tail.tt.at(-1)!.s;
    // 平日・土休日以外の時刻表 (一部の路線にある Saturday, Holiday など) は図でも使っていない
    const byGroup = index.get(calendarOf(head));
    if (!byGroup) continue;

    parts.forEach((tt, p) => {
      tt.tt.forEach((e, k) => {
        // 路線の最後の駅からは、次の路線の最初の駅として発車する
        if (!e.d || k === tt.tt.length - 1) return;
        const group = groupOf(e.s);
        const prev = parts[p - 1];
        const boundary = k === 0 && prev && groupOf(prev.tt.at(-1)!.s) === group;
        const list = byGroup.get(group) ?? [];
        list.push([parseTime(e.d), tt.r, tt.y, tt.d, destination, boundary ? [tt.id, prev.id] : [tt.id]]);
        byGroup.set(group, list);
      });
    });
  }
  for (const byGroup of index.values()) for (const list of byGroup.values()) list.sort((a, b) => a[0] - b[0]);
  return index;
}

export function departures(): Plugin {
  let index: Index | undefined;
  const getIndex = () => (index ??= buildIndex());
  return {
    name: "departures",
    configureServer(server) {
      const prefix = `${server.config.base}departures/`;
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent(req.url?.split("?")[0] ?? "");
        if (!url.startsWith(prefix)) return next();
        const [calendar, file] = url.slice(prefix.length).split("/");
        const list = getIndex()
          .get(calendar as Calendar)
          ?.get(file?.replace(/\.json$/, "") ?? "");
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(list ?? []));
      });
    },
    generateBundle() {
      for (const [calendar, byGroup] of getIndex()) {
        for (const [group, list] of byGroup) {
          this.emitFile({ type: "asset", fileName: departuresPath(calendar, group), source: JSON.stringify(list) });
        }
      }
    },
  };
}
