import type { TrainRef } from "./DiagramPage";
import { directionName, formatTime, rideRailwayNames, trainTitle, typeColor, typeName } from "./format";
import type { Journey, Ride } from "./journeys";
import { type Connection, type Diagram, type Stop, arrOf, railwayName } from "./model";
import { railwayById } from "./mt3d";

interface Props {
  selected: TrainRef;
  connections: Connection[];
  /** 区間図での乗り継ぎ */
  journeys?: { before: Journey[]; after: Journey[] };
  onSelectConnection: (c: Connection) => void;
  onSelectRide: (r: Ride) => void;
  onClose: () => void;
}

/** 選択した列車の停車駅と、各駅での乗換先 */
export function TrainPanel({ selected, connections, journeys, onSelectConnection, onSelectRide, onClose }: Props) {
  const { diagram, train } = selected;
  return (
    <aside className="train-panel">
      <h3>
        <span className="swatch" style={{ background: typeColor(train.stops[0].type) }} />
        {trainTitle(train)}
        <button className="close" onClick={onClose} aria-label="一覧を閉じる">
          ×
        </button>
      </h3>
      <p className="sub">
        {diagram.kind === "section" && (
          <span className="ride-railways">{rideRailwayNames(train.stops)}</span>
        )}
        {train.origin}発 / {train.number}
      </p>
      <ol>
        {train.stops.map((s, i) => (
          <li key={i}>
            <div className="stop">
              <span className="name">{diagram.rows[s.row].name}</span>
              <span className="time">
                {s.arr !== undefined && s.arr !== s.dep && `${formatTime(s.arr)}着 `}
                {s.dep !== undefined && `${formatTime(s.dep)}発`}
              </span>
            </div>
            <ConnectionTable
              from={s}
              connections={connections.filter((c) => c.from === s)}
              onSelect={onSelectConnection}
            />
          </li>
        ))}
      </ol>
      {journeys && (
        <>
          <JourneyList
            title={`${diagram.rows[0].name}からこの列車へ`}
            journeys={journeys.before}
            diagram={diagram}
            onSelectRide={onSelectRide}
          />
          <JourneyList
            title={`この列車から${diagram.rows.at(-1)!.name}へ`}
            journeys={journeys.after}
            diagram={diagram}
            onSelectRide={onSelectRide}
          />
        </>
      )}
    </aside>
  );
}

interface ConnectionTableProps {
  from: Stop;
  connections: Connection[];
  onSelect: (c: Connection) => void;
}

/**
 * 1 つの停車駅での乗換先を、路線・方向ごとにまとめた表。
 * 列幅を固定しているので、駅をまたいでも時刻・待ち時間・種別・行先の列がそろう
 */
function ConnectionTable({ from, connections, onSelect }: ConnectionTableProps) {
  if (connections.length === 0) return null;
  const groups = new Map<string, Connection[]>();
  for (const c of connections) {
    const key = `${c.railway}|${c.direction}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return (
    <table className="connections">
      <colgroup>
        <col className="time" />
        <col className="wait" />
        <col className="type" />
        <col />
      </colgroup>
      {[...groups.values()].map((list) => {
        const { railway, direction } = list[0];
        return (
          <tbody key={`${railway}|${direction}`}>
            <tr className="group">
              <th colSpan={4}>
                <span className="swatch" style={{ background: railwayById.get(railway)?.color }} />
                {railwayName(railway)} <small>{directionName(direction)}</small>
              </th>
            </tr>
            {list.map((c, i) => (
              <tr key={i} className="connection" onClick={() => onSelect(c)}>
                <td>{formatTime(c.time)}</td>
                <td className="wait">+{c.time - arrOf(from)}</td>
                <td>
                  <span className="swatch" style={{ background: typeColor(c.type) }} />
                  {typeName(c.type)}
                </td>
                <td className="destination">{c.destination}</td>
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

interface JourneyListProps {
  title: string;
  journeys: Journey[];
  diagram: Diagram;
  onSelectRide: (r: Ride) => void;
}

/** 乗り継ぎごとに、駅 (着・発) と乗る列車の行を交互に並べた表 */
function JourneyList({ title, journeys, diagram, onSelectRide }: JourneyListProps) {
  return (
    <section className="journeys">
      <h4>{title}</h4>
      {journeys.length === 0 && <p className="sub">乗り換えなし</p>}
      {journeys.map((j, i) => (
        <table key={i} className="journey">
          <colgroup>
            <col className="time" />
            <col className="time" />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th colSpan={3}>
                {j.kinds.join("・")} <small>(乗換 {j.rides.length - 1} 回)</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {j.rides.map((r, k) => {
              const b = r.train.stops[r.board];
              const a = r.train.stops[r.alight];
              const prev = j.rides[k - 1];
              const prevArr = prev && arrOf(prev.train.stops[prev.alight]);
              return [
                <tr key={`s${k}`} className="station">
                  <td>{prevArr !== undefined && `${formatTime(prevArr)}着`}</td>
                  <td>{formatTime(b.dep!)}発</td>
                  <td>{diagram.rows[b.row].name}</td>
                </tr>,
                <tr key={`r${k}`} className="ride" onClick={() => onSelectRide(r)}>
                  <td colSpan={2} className="duration">
                    {arrOf(a) - b.dep!}分
                  </td>
                  <td style={{ borderLeftColor: typeColor(b.type) }}>
                    <span className="ride-railways">{rideRailwayNames(r.train.stops, r.board, r.alight)}</span>
                    {typeName(b.type)} {r.train.destination}行
                  </td>
                </tr>,
                k === j.rides.length - 1 && (
                  <tr key="end" className="station">
                    <td>{formatTime(arrOf(a))}着</td>
                    <td />
                    <td>{diagram.rows[a.row].name}</td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      ))}
    </section>
  );
}
