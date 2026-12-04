/**
 * Text as the viewer's searches compare it: lowercase, with Vietnamese and other Latin
 * diacritics dropped, so "huy" finds "Huỷ" and "dang nhap" finds "Đăng nhập". Only the combining
 * marks of U+0300–U+036F are dropped: the voiced marks of Japanese kana (U+3099, U+309A) are
 * composed back, so "ガ" stays "ガ" and never matches "カ". Hangul and Han are left as they are.
 */

const COMBINING = /[̀-ͯ]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the class is every ASCII character
const ASCII = /^[\u0000-\u007f]*$/;

/** One grapheme folded, in any normal form it was written in. */
function foldChar(char: string): string {
  if (char.length === 1 && char.charCodeAt(0) < 0x80) return char.toLowerCase();
  return char
    .normalize("NFD")
    .replace(COMBINING, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/đ/g, "d");
}

/** Splits text into what a reader sees as one character: a base and the marks on it. */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * `foldText`, with where each UTF-16 unit of the folded text came from in `text`: `map[i]` is the
 * index in `text` of the character that unit was folded from. Each grapheme is folded alone, so
 * the map holds even where folding changes the length (a Vietnamese letter written with its marks
 * apart folds to one unit), and kana or Hangul written decomposed compose like a typed query.
 */
export function foldWithMap(text: string): { folded: string; map: number[] } {
  let folded = "";
  const map: number[] = [];
  for (const { segment, index } of graphemes.segment(text)) {
    const out = foldChar(segment);
    for (let i = 0; i < out.length; i++) map.push(index);
    folded += out;
  }
  return { folded, map };
}

/** Text as searches compare it; see the module comment. */
export function foldText(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase();
  return foldWithMap(text).folded;
}

/**
 * Where a folded match `[start, start + length)` sits in the text it was folded from, as
 * `[from, to)` indices of that text.
 */
export function unfoldRange(
  text: string,
  map: readonly number[],
  start: number,
  length: number,
): [number, number] {
  const from = map[start] ?? text.length;
  const end = start + length;
  return [from, end < map.length ? (map[end] as number) : text.length];
}
