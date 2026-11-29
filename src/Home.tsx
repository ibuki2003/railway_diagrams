import { linePresets, pathPresets } from "./presets";

/** ページの選択。フォームは GET でそのままクエリになる */
export function Home({ error }: { error?: string }) {
  return (
    <div className="home">
      <h1>Railway Diagrams</h1>
      {error && <p className="error">{error}</p>}
      <section>
        <h2>路線</h2>
        <ul>
          {linePresets.map((p) => (
            <li key={p.line}>
              <a href={`?line=${encodeURIComponent(p.line)}`}>{p.name}</a>
            </li>
          ))}
        </ul>
        <form>
          <input name="line" placeholder="南北_目黒" required />
          <button>表示</button>
        </form>
        <p className="help">直通する路線を上から順に _ でつなぐ。</p>
      </section>
      <section>
        <h2>区間</h2>
        <ul>
          {pathPresets.map((p) => (
            <li key={p.path}>
              <a href={`?path=${encodeURIComponent(p.path)}`}>{p.name}</a>
            </li>
          ))}
        </ul>
        <form>
          <input name="path" placeholder="渋谷-武蔵小杉_東横-日吉" required />
          <button>表示</button>
        </form>
        <p className="help">
          駅を - でつなぐ (乗換駅を挟んでもよい)。駅の後ろに _路線 を付けると、次の駅までに通る路線を限定する。
          駅・路線は日本語名・英語名・ID のどれでもよい。
        </p>
      </section>
    </div>
  );
}
