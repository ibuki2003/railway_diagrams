// 乗換先の一覧に使う、駅 (乗換グループ) ごと・曜日ごとの発車一覧を mini-tokyo-3d の時刻表から作る Vite プラグイン。
// 路線図で列車を選んだとき、停車駅を通る他路線の時刻表を丸ごと読まずに済ませるためのもの。
//
// 作った一覧は node_modules/.cache/departures/ に置き、入力 (上流のデータと、この前処理のコード) の
// サイズ・更新時刻が変わらない限り使い回す。dev サーバーではそこから返し、ビルドでは出力先へハードリンクする。

import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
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

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA_DIR = path.join(ROOT, "vendor/mini-tokyo-3d/data");
const TIMETABLE_DIR = path.join(DATA_DIR, "train-timetables");
const CACHE_DIR = path.join(ROOT, "node_modules/.cache/departures");
/** 一覧を作ったときの入力の状態 */
const KEY_FILE = "key.json";

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8"));

/** 入力のファイルのサイズと更新時刻。git の checkout・pull は書き換えたファイルの更新時刻を新しくするので、これで変更を検出できる */
function inputKey(): string {
  const files = [
    ...readdirSync(TIMETABLE_DIR).map((f) => path.join(TIMETABLE_DIR, f)),
    path.join(DATA_DIR, "station-groups.json"),
    import.meta.filename,
    path.join(ROOT, "src/mt3dFormat.ts"),
  ].sort();
  return JSON.stringify(
    files.map((f) => {
      const s = statSync(f);
      return [path.relative(ROOT, f), s.size, s.mtimeMs];
    }),
  );
}

/** 一覧を作るのに要る分だけ残した時刻表 (全路線の時刻表を一度に持つと重いので) */
interface Compact {
  id: string;
  r: string;
  y: string;
  d: string;
  calendar: Calendar;
  /** 終着駅 */
  last: string;
  pt?: string[];
  nt?: string[];
  /** [駅, 発時刻 (分)] */
  stops: [string, number | undefined][];
}

function loadCompact(): Compact[] {
  return readdirSync(TIMETABLE_DIR).flatMap((f) =>
    readJson<Timetable[]>(path.join(TIMETABLE_DIR, f)).map((tt): Compact => ({
      id: tt.id,
      r: tt.r,
      y: tt.y,
      d: tt.d,
      calendar: calendarOf(tt),
      last: tt.ds?.[0] ?? tt.tt.at(-1)!.s,
      pt: tt.pt,
      nt: tt.nt,
      stops: tt.tt.map((e) => [e.s, e.d ? parseTime(e.d) : undefined]),
    })),
  );
}

/** 曜日ごとに、乗換グループのキー → 発車 を作って dir に書き出す */
function writeDepartures(dir: string) {
  const groupOf = groupIndex(readJson<string[][][]>(path.join(DATA_DIR, "station-groups.json")));
  const timetables = loadCompact();
  const byId = new Map(timetables.map((tt) => [tt.id, tt]));
  const known = (refs?: string[]) => refs?.find((id) => byId.has(id));

  for (const calendar of calendars) {
    const byGroup = new Map<string, DepartureRecord[]>();
    for (const head of timetables) {
      if (head.calendar !== calendar || known(head.pt)) continue;
      // 直通運転を全路線でつなぎ、行先はつないだ列車の終着駅にする
      const parts: Compact[] = [];
      for (let tt: Compact | undefined = head; tt; tt = byId.get(known(tt.nt) ?? "")) parts.push(tt);
      const destination = parts.at(-1)!.last;

      parts.forEach((tt, p) => {
        tt.stops.forEach(([station, dep], k) => {
          // 路線の最後の駅からは、次の路線の最初の駅として発車する
          if (dep === undefined || k === tt.stops.length - 1) return;
          const group = groupOf(station);
          const prev = parts[p - 1];
          const boundary = k === 0 && prev && groupOf(prev.stops.at(-1)![0]) === group;
          const list = byGroup.get(group) ?? [];
          list.push([dep, tt.r, tt.y, tt.d, destination, boundary ? [tt.id, prev.id] : [tt.id]]);
          byGroup.set(group, list);
        });
      });
    }
    mkdirSync(path.join(dir, path.dirname(departuresPath(calendar, "_"))), { recursive: true });
    for (const [group, list] of byGroup) {
      list.sort((a, b) => a[0] - b[0]);
      writeFileSync(path.join(dir, departuresPath(calendar, group)), JSON.stringify(list));
    }
  }
}

/** キャッシュの一覧を、入力が変わっていれば作り直す。一覧の置き場所 (departuresPath の起点) を返す */
function ensureCache(): string {
  const key = inputKey();
  const files = path.join(CACHE_DIR, "files");
  const keyFile = path.join(CACHE_DIR, KEY_FILE);
  if (existsSync(keyFile) && readFileSync(keyFile, "utf8") === key) return files;

  // 途中で止まっても壊れた一覧が残らないよう、別の場所に作ってから置き換える
  const tmp = `${CACHE_DIR}.tmp`;
  rmSync(tmp, { recursive: true, force: true });
  writeDepartures(path.join(tmp, "files"));
  writeFileSync(path.join(tmp, KEY_FILE), key);
  rmSync(CACHE_DIR, { recursive: true, force: true });
  renameSync(tmp, CACHE_DIR);
  return files;
}

/**
 * src 以下のファイルを dst 以下にハードリンクする (大量の一覧を毎回コピーしないため)。
 * 別のファイルシステムでリンクできなければコピーする
 */
function linkTree(src: string, dst: string) {
  mkdirSync(dst, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    const [from, to] = [path.join(src, e.name), path.join(dst, e.name)];
    if (e.isDirectory()) linkTree(from, to);
    else
      try {
        linkSync(from, to);
      } catch {
        copyFileSync(from, to);
      }
  }
}

export function departures(): Plugin {
  let outDir = "";
  return {
    name: "departures",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      const prefix = `${server.config.base}departures/`;
      let files: string | undefined;
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent(req.url?.split("?")[0] ?? "");
        if (!url.startsWith(prefix)) return next();
        files ??= ensureCache();
        const file = path.join(files, "departures", url.slice(prefix.length));
        res.setHeader("Content-Type", "application/json");
        // 発車のない駅の一覧は作らない
        res.end(file.startsWith(files) && existsSync(file) ? readFileSync(file) : "[]");
      });
    },
    writeBundle() {
      linkTree(path.join(ensureCache(), "departures"), path.join(outDir, "departures"));
    },
  };
}
