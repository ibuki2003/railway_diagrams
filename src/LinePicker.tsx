import { ComboInput, matchByName } from "./ComboInput";
import { useEffect, useMemo, useState } from "react";
import { chainStations, railwayName } from "./model";
import { hasTimetable, railwayById, railways, stationById, titleOf, transferGroupOf } from "./mt3d";
import { formatLine } from "./spec";
import { type ThroughPartner, throughPartners } from "./through";

const Swatch = ({ railway }: { railway: string }) => (
  <span className="swatch" style={{ background: railwayById.get(railway)?.color }} />
);

/** 直通先の候補。押すとその端に路線を足す */
function PartnerList({ list, add }: { list?: ThroughPartner[]; add: (id: string) => void }) {
  return (
    <ul className="chips partners">
      {!list && <li className="help">直通先を読み込み中…</li>}
      {list?.length === 0 && <li className="help">直通先なし</li>}
      {list?.map((p) => (
        <li key={p.railway}>
          <button onClick={() => add(p.railway)}>
            + <Swatch railway={p.railway} />
            {railwayName(p.railway)} <small>{p.count}本</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

const stationName = (id: string) => titleOf(stationById.get(id)!.title);

/**
 * 時刻表のある路線。同じ名前の路線 (支線や連絡線が別の路線として分かれているもの) を
 * 見分けられるよう、区間を添える
 */
const candidates = railways
  .filter((r) => hasTimetable(r.id))
  .map((r) => ({
    key: r.id,
    label: titleOf(r.title),
    names: [r.id, r.title.ja ?? "", r.title.en ?? ""],
    detail: `${stationName(r.stations[0])}〜${stationName(r.stations.at(-1)!)}`,
    color: r.color,
  }));

/** 路線図の路線を選ぶ。最初の 1 路線を選んだ後は、上端・下端の直通先をたどって伸ばす */
export function LinePicker() {
  const [chain, setChain] = useState<string[]>([]);
  const [query, setQuery] = useState("");

  const ends = useMemo(() => {
    if (chain.length === 0) return undefined;
    const st = chainStations(chain);
    return { top: st[0], bottom: st.at(-1)! };
  }, [chain]);

  const [partners, setPartners] = useState<{ top: ThroughPartner[]; bottom: ThroughPartner[] }>();
  useEffect(() => {
    setPartners(undefined);
    if (!ends) return;
    let alive = true;
    const notInChain = (l: ThroughPartner[]) => l.filter((p) => !chain.includes(p.railway));
    Promise.all([
      throughPartners(chain[0], transferGroupOf(ends.top)),
      throughPartners(chain.at(-1)!, transferGroupOf(ends.bottom)),
    ]).then(([top, bottom]) => alive && setPartners({ top: notInChain(top), bottom: notInChain(bottom) }));
    return () => {
      alive = false;
    };
  }, [chain, ends]);

  if (!ends) {
    return (
      <div className="line-picker">
        <ComboInput
          value={query}
          onChange={setQuery}
          placeholder="路線名で検索"
          complete={(value) => ({ from: 0, to: value.length, options: matchByName(candidates, value, 15) })}
          onPick={(o) => setChain([o.key])}
        />
      </div>
    );
  }

  return (
    <div className="line-picker">
      <PartnerList list={partners?.top} add={(id) => setChain([id, ...chain])} />
      <div className="end-station">↑ {stationName(ends.top)}</div>
      <ol className="chain">
        {chain.map((id, i) => (
          <li key={id}>
            <Swatch railway={id} />
            {railwayName(id)}
            {(i === 0 || i === chain.length - 1) && (
              <button
                className="remove"
                aria-label={`${railwayName(id)}を外す`}
                onClick={() => setChain(chain.filter((x) => x !== id))}
              >
                ×
              </button>
            )}
          </li>
        ))}
      </ol>
      <div className="end-station">↓ {stationName(ends.bottom)}</div>
      <PartnerList list={partners?.bottom} add={(id) => setChain([...chain, id])} />
      <a className="open" href={formatLine(chain)}>
        この路線図を開く
      </a>
    </div>
  );
}
