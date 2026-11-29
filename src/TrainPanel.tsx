import type { TrainRef } from "./DiagramPage";
import { formatTime, trainTitle, typeColor, typeName } from "./format";
import type { Journey, Ride } from "./journeys";
import { type Connection, type Diagram, arrOf, railwayName } from "./model";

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
            {connections
              .filter((c) => c.from === s)
              .map((c, j) => (
                <button key={j} className="connection" onClick={() => onSelectConnection(c)}>
                  <span className="swatch" style={{ background: typeColor(c.type) }} />
                  {c.diagram === diagram && diagram.main.has(c.railway) ? "" : `[${railwayName(c.railway)}] `}
                  {typeName(c.type)} {c.destination}行 {formatTime(c.time)}発
                  <small>
                    {" "}
                    (+{c.time - arrOf(s)}分, 次 {c.next})
                  </small>
                </button>
              ))}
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

interface JourneyListProps {
  title: string;
  journeys: Journey[];
  diagram: Diagram;
  onSelectRide: (r: Ride) => void;
}

function JourneyList({ title, journeys, diagram, onSelectRide }: JourneyListProps) {
  return (
    <section className="journeys">
      <h4>{title}</h4>
      {journeys.length === 0 && <p className="sub">乗り換えなし</p>}
      {journeys.map((j, i) => (
        <div key={i} className="journey">
          <div className="kinds">
            {j.kinds.join("・")} <small>(乗換 {j.rides.length - 1} 回)</small>
          </div>
          {j.rides.map((r, k) => {
            const b = r.train.stops[r.board];
            const a = r.train.stops[r.alight];
            return (
              <button key={k} className="connection" onClick={() => onSelectRide(r)}>
                <span className="swatch" style={{ background: typeColor(b.type) }} />
                {typeName(b.type)} {r.train.destination}行 {diagram.rows[b.row].name} {formatTime(b.dep!)}発 →{" "}
                {diagram.rows[a.row].name} {formatTime(arrOf(a))}着
              </button>
            );
          })}
        </div>
      ))}
    </section>
  );
}
