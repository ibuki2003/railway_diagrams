import { LinePicker } from "./LinePicker";
import { PathPicker } from "./PathPicker";

/** ページの選択。路線・区間を選んで図を開く */
export function Home({ error }: { error?: string }) {
  return (
    <div className="home">
      <h1>Railway Diagrams</h1>
      {error && <p className="error">{error}</p>}
      <section>
        <h2>路線</h2>
        <LinePicker />
      </section>
      <section>
        <h2>区間</h2>
        <PathPicker />
      </section>
    </div>
  );
}
