// よみがなでの検索。データによみがながないので、入力したかなをローマ字に変え、
// 英語名 (ヘボン式・長音記号なし) と比べる。
// 長音や促音、撥音の書き方の揺れは両方から落とし、粗く一致させる (大野と小野が同じになる程度の粗さ)。

const BASE: Record<string, string> = {};
const rows: [string, string[]][] = [
  ["", ["a", "i", "u", "e", "o"]],
  ["k", ["ka", "ki", "ku", "ke", "ko"]],
  ["s", ["sa", "shi", "su", "se", "so"]],
  ["t", ["ta", "chi", "tsu", "te", "to"]],
  ["n", ["na", "ni", "nu", "ne", "no"]],
  ["h", ["ha", "hi", "fu", "he", "ho"]],
  ["m", ["ma", "mi", "mu", "me", "mo"]],
  ["y", ["ya", "", "yu", "", "yo"]],
  ["r", ["ra", "ri", "ru", "re", "ro"]],
  ["w", ["wa", "", "", "", "o"]],
  ["g", ["ga", "gi", "gu", "ge", "go"]],
  ["z", ["za", "ji", "zu", "ze", "zo"]],
  ["d", ["da", "ji", "zu", "de", "do"]],
  ["b", ["ba", "bi", "bu", "be", "bo"]],
  ["p", ["pa", "pi", "pu", "pe", "po"]],
];
const KANA = [
  "あいうえお",
  "かきくけこ",
  "さしすせそ",
  "たちつてと",
  "なにぬねの",
  "はひふへほ",
  "まみむめも",
  "や ゆ よ",
  "らりるれろ",
  "わ   を",
  "がぎぐげご",
  "ざじずぜぞ",
  "だぢづでど",
  "ばびぶべぼ",
  "ぱぴぷぺぽ",
];
rows.forEach(([, romaji], i) => [...KANA[i]].forEach((k, j) => k !== " " && (BASE[k] = romaji[j])));
BASE["ん"] = "n";
BASE["ゔ"] = "vu";

const SMALL_Y: Record<string, string> = { ゃ: "a", ゅ: "u", ょ: "o" };
const SMALL_V: Record<string, string> = { ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o" };

export const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

export const hasKana = (s: string) => /[ぁ-ゖァ-ヺ]/.test(s);

/** かな → ヘボン式のローマ字。かな以外はそのまま */
export function kanaToRomaji(s: string): string {
  let out = "";
  for (const c of toHiragana(s)) {
    const last = out.at(-1) ?? "";
    if (c in SMALL_Y && /i$/.test(out)) {
      // きゃ → kya、しゃ → sha、じゃ → ja
      out = out.slice(0, -1) + (/(sh|ch|j)$/.test(out.slice(0, -1)) ? "" : "y") + SMALL_Y[c];
    } else if (c in SMALL_V && /[aiueo]$/.test(last)) {
      // ふぁ → fa、てぃ → ti
      out = out.slice(0, -1) + SMALL_V[c];
    } else if (c === "っ" || c === "ー") {
      // 促音・長音は fold で落とすので何も足さない
    } else {
      out += BASE[c] ?? SMALL_Y[c] ?? SMALL_V[c] ?? c;
    }
  }
  return out;
}

/** ローマ字の書き方の揺れを落とした比較用の文字列 */
export function foldRomaji(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/m(?=[bmp])/g, "n") // shimbashi → shinbashi
    .replace(/([^aiueon])\1/g, "$1") // 促音: kk → k
    .replace(/tch/g, "ch") // hatchobori → hachobori
    .replace(/o[ou]/g, "o") // 長音
    .replace(/uu/g, "u");
}
