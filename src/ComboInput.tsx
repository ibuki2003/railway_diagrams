import { foldRomaji, hasKana, kanaToRomaji, toHiragana } from "./kana";
import { useState } from "react";

export interface ComboOption {
  key: string;
  label: string;
  /** 名前に添える補足 (区間など) */
  detail?: string;
  color?: string;
}

/** 入力のうち候補で置き換える範囲と、その候補 */
export interface Completion<T extends ComboOption> {
  from: number;
  to: number;
  options: T[];
}

interface Props<T extends ComboOption> {
  value: string;
  onChange: (value: string) => void;
  /** 入力とカーソル位置から、補完する範囲と候補を求める */
  complete: (value: string, caret: number) => Completion<T> | undefined;
  /** 候補を選んだとき。range は complete が返した置き換える範囲 */
  onPick: (option: T, range: { from: number; to: number }) => void;
  placeholder?: string;
}

/**
 * 候補を絞り込みながら選ぶ入力欄 (検索付きの select)。
 * 入力の一部 (区切った最後の語など) だけを補完することもできるよう、置き換える範囲は complete が決める。
 * 候補が開いているときの Enter は候補の選択、閉じているときはフォームの送信になる。
 */
export function ComboInput<T extends ComboOption>({ value, onChange, complete, onPick, placeholder }: Props<T>) {
  const [caret, setCaret] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const completion = open ? complete(value, caret) : undefined;
  const options = completion?.options ?? [];

  const pick = (o: T) => {
    onPick(o, completion!);
    // 次の入力まで閉じる (カーソル位置が置き換え前のままなので、開いたままだと古い語の候補が出る)
    setOpen(false);
    setActive(0);
  };

  return (
    <div className="combo">
      <input
        value={value}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={options.length > 0}
        autoComplete="off"
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart ?? e.target.value.length);
          setOpen(true);
          setActive(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onFocus={() => setOpen(true)}
        // 候補のクリック (pointerdown で処理) より後に閉じる
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (options.length === 0) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const d = e.key === "ArrowDown" ? 1 : -1;
            setActive((a) => (a + d + options.length) % options.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(options[Math.min(active, options.length - 1)]);
          }
        }}
      />
      {options.length > 0 && (
        <ul className="combo-options" role="listbox">
          {options.map((o, i) => (
            <li
              key={o.key}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              onPointerDown={(e) => {
                // 入力欄のフォーカスを保ったまま選ぶ
                e.preventDefault();
                pick(o);
              }}
              onPointerEnter={() => setActive(i)}
            >
              {o.color && <span className="swatch" style={{ background: o.color }} />}
              {o.label}
              {o.detail && <small> {o.detail}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 名前を比べる形 (小文字・ひらがな) と、よみがな検索用のローマ字。項目ごとに一度だけ求める */
const keysCache = new WeakMap<object, { names: string[]; romaji: string[] }>();
function keysOf(it: { names: string[] }) {
  let k = keysCache.get(it);
  if (!k) {
    const names = it.names.map((n) => toHiragana(n.normalize("NFKC").toLowerCase()));
    k = { names, romaji: it.names.map(foldRomaji).filter(Boolean) };
    keysCache.set(it, k);
  }
  return k;
}

/**
 * 名前の候補を、前方一致 → 部分一致の順に limit 件まで。一致の度合いが同じなら rank の大きい順。
 * かなの入力はローマ字に変え、名前 (英語名) のローマ字とも比べる (表記での一致より後に並べる)
 */
export function matchByName<T extends { names: string[]; rank?: number }>(
  items: T[],
  query: string,
  limit: number,
): T[] {
  const q = toHiragana(query.normalize("NFKC").trim().toLowerCase());
  if (!q) return [];
  const rq = hasKana(q) ? foldRomaji(kanaToRomaji(q)) : "";
  const match = (keys: string[], x: string) =>
    keys.some((n) => n.startsWith(x)) ? 0 : keys.some((n) => n.includes(x)) ? 1 : undefined;
  const score = (it: T) => {
    const k = keysOf(it);
    const direct = match(k.names, q);
    if (direct !== undefined) return direct;
    const byReading = rq ? match(k.romaji, rq) : undefined;
    return byReading === undefined ? undefined : 2 + byReading;
  };
  return items
    .map((it) => [score(it), it] as const)
    .filter((x): x is readonly [number, T] => x[0] !== undefined)
    .sort((a, b) => a[0] - b[0] || (b[1].rank ?? 0) - (a[1].rank ?? 0))
    .slice(0, limit)
    .map(([, it]) => it);
}
