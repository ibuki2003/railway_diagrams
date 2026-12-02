import { useState } from "react";
import { type ComboOption, ComboInput, matchByName } from "./ComboInput";
import { railwayName, stationNames } from "./model";
import { railwayById, stationById, stations, stationsInGroup, titleOf } from "./mt3d";
import { type Route, searchRoutes } from "./routeSearch";
import { formatPath, stationGroupsByName } from "./spec";

/** 駅名の区切り。駅名 (日本語) は空白や読点を含まない */
const SEPARATOR = /[\s,、，]+/;

/** 入力補完の候補。同じ名前の駅は 1 つにまとめ、どの路線の駅かを添える (多い順) */
const stationOptions: (ComboOption & { names: string[]; rank: number })[] = (() => {
  const byName = new Map<string, { names: Set<string>; railways: Set<string> }>();
  for (const s of stations) {
    const name = titleOf(s.title);
    const e = byName.get(name) ?? { names: new Set(), railways: new Set() };
    e.names.add(name);
    if (s.title.en) e.names.add(s.title.en);
    e.railways.add(railwayName(s.railway));
    byName.set(name, e);
  }
  return [...byName].map(([name, e]) => {
    const rs = [...e.railways];
    return {
      key: name,
      label: name,
      names: [...e.names],
      // 路線の多く集まる駅ほど目的地になりやすい
      rank: rs.length,
      detail: rs.slice(0, 3).join("・") + (rs.length > 3 ? ` ほか${rs.length - 3}路線` : ""),
    };
  });
})();

const transferName = (group: string, fromRailway: string, toRailway: string) => {
  const ids = stationsInGroup(group);
  return stationNames(
    [fromRailway, toRailway].flatMap((railway) => ids.filter((id) => stationById.get(id)?.railway === railway)),
  );
};

type Choice = { route: Route } | { from: string; to: string; directRailways: string[] };

/** 経路の区間ごと (入力した駅から次の駅まで) の候補と、選んだ候補 */
interface Segment {
  from: string;
  to: string;
  choices: Choice[];
  chosen: number;
}

function routeChoices(routes: Route[]): Choice[] {
  // 同名の別駅を結ぶ候補は混ぜず、両端の乗換グループが一致する直通候補だけをまとめる
  const direct = new Map<string, { from: string; to: string; directRailways: string[] }>();
  for (const { rides } of routes) {
    if (rides.length !== 1) continue;
    const { from, to, railway } = rides[0];
    const key = `${from}>${to}`;
    const choice = direct.get(key) ?? { from, to, directRailways: [] };
    choice.directRailways.push(railway);
    direct.set(key, choice);
  }
  return [...routes.map((route) => ({ route })), ...[...direct.values()].filter((c) => c.directRailways.length >= 2)];
}

/** カーソルのある語 (区切りで挟まれた範囲) */
function wordAt(value: string, caret: number) {
  let from = caret;
  while (from > 0 && !SEPARATOR.test(value[from - 1])) from--;
  let to = caret;
  while (to < value.length && !SEPARATOR.test(value[to])) to++;
  return { from, to, word: value.slice(from, caret) };
}

/**
 * 区間図の経路を選ぶ。「横浜 武蔵小杉 目黒」のように駅名を区切って入力し、
 * 隣り合う駅の間ごとに経路の候補から選ぶ
 */
export function PathPicker() {
  const [text, setText] = useState("");
  const [segments, setSegments] = useState<Segment[]>();
  const [error, setError] = useState<string>();

  const search = () => {
    setSegments(undefined);
    setError(undefined);
    const names = text.split(SEPARATOR).filter(Boolean);
    if (names.length < 2) return setError("駅を 2 つ以上、空白か読点で区切って入力してください");
    const groups = names.map((n) => stationGroupsByName(n));
    const unknown = names.find((_, i) => groups[i].length === 0);
    if (unknown !== undefined) return setError(`駅「${unknown}」が見つかりません`);
    const result: Segment[] = [];
    for (let i = 0; i + 1 < names.length; i++) {
      const routes = searchRoutes(groups[i], groups[i + 1]);
      if (routes.length === 0) return setError(`${names[i]} から ${names[i + 1]} への経路が見つかりません`);
      result.push({ from: names[i], to: names[i + 1], choices: routeChoices(routes), chosen: 0 });
    }
    setSegments(result);
  };

  // 選んだ候補をつないで ?path= にする。路線指定なしの区間には駅だけを書く
  const selected = segments?.map((s) => s.choices[s.chosen]);
  const last = selected?.at(-1);
  const href =
    selected && last &&
    formatPath([
      ...selected.flatMap((c): { group: string; railways?: string[] }[] =>
        "route" in c ? c.route.rides.map((r) => ({ group: r.from, railways: [r.railway] })) : [{ group: c.from }],
      ),
      { group: "route" in last ? last.route.rides.at(-1)!.to : last.to },
    ]);

  return (
    <div className="path-picker">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <ComboInput
          value={text}
          onChange={setText}
          placeholder="横浜 武蔵小杉 目黒"
          complete={(value, caret) => {
            const w = wordAt(value, caret);
            return { from: w.from, to: w.to, options: matchByName(stationOptions, w.word, 10) };
          }}
          onPick={(o, { from, to }) => {
            const rest = text.slice(to);
            setText(text.slice(0, from) + o.label + (rest.startsWith(" ") ? rest : " " + rest));
          }}
        />
        <button>経路を探す</button>
      </form>
      {error && <p className="error">{error}</p>}
      {segments?.map((seg, i) => (
        <fieldset key={i} className="routes">
          <legend>
            {seg.from} → {seg.to}
          </legend>
          {seg.choices.map((c, k) => (
            <label key={k}>
              <input
                type="radio"
                checked={seg.chosen === k}
                onChange={() => setSegments(segments.map((s, j) => (j === i ? { ...s, chosen: k } : s)))}
              />
              {"route" in c ? <RouteLabel route={c.route} /> : (
                <span className="route">
                  路線指定なし <small>{c.directRailways.map(railwayName).join("・")}</small>
                </span>
              )}
            </label>
          ))}
        </fieldset>
      ))}
      {href && (
        <a className="open" href={href}>
          この区間図を開く
        </a>
      )}
    </div>
  );
}

function RouteLabel({ route }: { route: Route }) {
  return (
    <span className="route">
      {route.rides.map((r, i) => (
        <span key={i}>
          {i > 0 && <span className="transfer"> → {transferName(r.from, route.rides[i - 1].railway, r.railway)} → </span>}
          <span className="swatch" style={{ background: railwayById.get(r.railway)?.color }} />
          {railwayName(r.railway)}
        </span>
      ))}
      <small>
        {" "}
        {route.km.toFixed(1)}km・{route.rides.length === 1 ? "乗換なし" : `乗換${route.rides.length - 1}回`}
      </small>
    </span>
  );
}
