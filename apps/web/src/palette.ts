import type { SearchEntry } from "@groundboard/schema";
import type { AtlasBoard, AtlasIndex, AtlasRef } from "./api.ts";
import { orderedBoards } from "./atlas-nav.ts";
import { type ContentLang, languageName } from "./content-lang.ts";
import { foldText, foldWithMap, unfoldRange } from "./fold-text.ts";
import { t } from "./i18n.ts";
import type { BoardNode } from "./sources.ts";

/** At most this many results per group. */
export const PALETTE_LIMIT = 8;
/** The shortest query, once trimmed, that searches the text of every board. */
export const CONTENT_MIN_QUERY = 2;
/** About how many characters of a line a content result shows around its match. */
export const SNIPPET_CHARS = 80;

/** Something the viewer does, rather than a place to go. */
export type PaletteCommand = {
  title: string;
  /** Other words it is found by. */
  keywords: string[];
} & ({ id: "openBeside" } | { id: "contentLang"; lang: ContentLang });

export type PaletteItem =
  | { type: "board"; board: AtlasBoard }
  | { type: "node"; node: BoardNode }
  | { type: "content"; content: ContentMatch }
  | { type: "ref"; ref: AtlasRef }
  | { type: "command"; command: PaletteCommand };

/** A match in the text of a board, which may not be open. */
export interface ContentMatch {
  slug: string;
  boardTitle: string;
  /** The node (or message) to select; absent when the text is the board's own. */
  nodeId?: string;
  /** The line that matched, as written, cut around the match with "…" where it was cut. */
  snippet: string;
  /** Where the match is in `snippet`: `[from, to)`. */
  match: [number, number];
}

export interface PaletteGroup {
  title: string;
  items: PaletteItem[];
}

/** Folded fields, kept between keystrokes: the same few strings are folded again and again. */
const foldedFields = new Map<string, string>();
const MAX_FOLDED_FIELDS = 20_000;

function folded(field: string): string {
  let value = foldedFields.get(field);
  if (value === undefined) {
    if (foldedFields.size >= MAX_FOLDED_FIELDS) foldedFields.clear();
    value = foldText(field);
    foldedFields.set(field, value);
  }
  return value;
}

/**
 * How well `fields` match the folded needle: 0 when one starts with it, 1 when one contains it,
 * null when none does. A blank needle matches everything equally. Case and Latin diacritics
 * are ignored on both sides.
 */
function rank(needle: string, fields: readonly string[]): number | null {
  if (needle === "") return 0;
  let best: number | null = null;
  for (const field of fields) {
    const text = folded(field);
    if (text.startsWith(needle)) return 0;
    if (best === null && text.includes(needle)) best = 1;
  }
  return best;
}

/** Items that match, prefix matches first, each kept in its source order, at most the limit. */
function pick<T>(items: readonly T[], needle: string, fields: (item: T) => string[]): T[] {
  return items
    .map((item, index) => ({ item, index, score: rank(needle, fields(item)) }))
    .filter((r): r is { item: T; index: number; score: number } => r.score !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, PALETTE_LIMIT)
    .map((r) => r.item);
}

/** The folded texts of a search entry, by entry, so a keystroke never folds the atlas again. */
const foldedEntries = new WeakMap<SearchEntry, { text: string; texts: Map<string, string> }>();

function foldedEntry(entry: SearchEntry, lang: ContentLang): { source: string; shown?: string } {
  let cached = foldedEntries.get(entry);
  if (cached === undefined) {
    cached = { text: foldText(entry.text), texts: new Map() };
    foldedEntries.set(entry, cached);
  }
  const translated = lang === "source" ? undefined : entry.texts?.[lang];
  if (translated === undefined) return { source: cached.text };
  let shown = cached.texts.get(lang);
  if (shown === undefined) {
    shown = foldText(translated);
    cached.texts.set(lang, shown);
  }
  return { source: cached.text, shown };
}

/**
 * Where the folded needle matches a folded text: the start of a line first, else the first
 * match anywhere. `score` is 0 at the start of a line and 1 elsewhere; null when it does not.
 */
function matchIn(text: string, needle: string): { at: number; score: number } | null {
  const first = text.indexOf(needle);
  if (first === -1) return null;
  if (first === 0 || text[first - 1] === "\n") return { at: first, score: 0 };
  const lineStart = text.indexOf(`\n${needle}`, first);
  return lineStart === -1 ? { at: first, score: 1 } : { at: lineStart + 1, score: 0 };
}

/**
 * The line of `text` that holds the folded match at `at`, as written, cut to about
 * `SNIPPET_CHARS` around the match, and where the match is in what is shown.
 */
export function snippetOf(
  text: string,
  at: number,
  length: number,
): { snippet: string; match: [number, number] } {
  const { map } = foldWithMap(text);
  const [from, to] = unfoldRange(text, map, at, length);
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  const newline = text.indexOf("\n", to);
  const lineEnd = newline === -1 ? text.length : newline;
  let start = lineStart;
  let end = lineEnd;
  if (end - start > SNIPPET_CHARS) {
    // Some context before the match, the rest after it; the match itself is never cut.
    start = Math.max(
      lineStart,
      Math.min(from - Math.floor(SNIPPET_CHARS / 3), lineEnd - SNIPPET_CHARS),
    );
    end = Math.min(lineEnd, Math.max(to, start + SNIPPET_CHARS));
    // Never through a character: an emoji or a letter written with its marks apart stays whole.
    // Every index in `map` starts a grapheme, and `from` and `to` are such indices themselves.
    const boundaries = new Set(map);
    while (start < from && !boundaries.has(start)) start += 1;
    while (end > to && end < text.length && !boundaries.has(end)) end -= 1;
  }
  const before = start > lineStart ? "…" : "";
  const after = end < lineEnd ? "…" : "";
  return {
    snippet: `${before}${text.slice(start, end)}${after}`,
    match: [from - start + before.length, to - start + before.length],
  };
}

/**
 * Matches in the text of every board, in the language shown and as written: the start of a line
 * first, then in the sidebar's board order and each board's own order. A place already listed
 * among the nodes of the board on screen is left out.
 */
function contentMatches(
  atlas: AtlasIndex,
  needle: string,
  lang: ContentLang,
  listed: { slug: string; nodeIds: ReadonlySet<string> } | undefined,
): ContentMatch[] {
  const found: Array<{
    score: number;
    order: number;
    board: AtlasBoard;
    entry: SearchEntry;
    inShown: boolean;
    at: number;
  }> = [];
  let order = 0;
  for (const board of orderedBoards(atlas)) {
    for (const entry of board.search ?? []) {
      order += 1;
      if (
        listed !== undefined &&
        board.slug === listed.slug &&
        entry.nodeId !== undefined &&
        listed.nodeIds.has(entry.nodeId)
      ) {
        continue;
      }
      const texts = foldedEntry(entry, lang);
      const shown = texts.shown === undefined ? null : matchIn(texts.shown, needle);
      const source = shown?.score === 0 ? null : matchIn(texts.source, needle);
      // The translation wins a tie: it is what the board shows.
      const best =
        shown !== null && (source === null || shown.score <= source.score) ? shown : source;
      if (best === null) continue;
      found.push({ score: best.score, order, board, entry, inShown: best === shown, at: best.at });
    }
  }
  return found
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, PALETTE_LIMIT)
    .map(({ board, entry, inShown, at }) => {
      const text = inShown ? (entry.texts?.[lang] as string) : entry.text;
      return {
        slug: board.slug,
        boardTitle: board.title,
        ...(entry.nodeId !== undefined ? { nodeId: entry.nodeId } : {}),
        ...snippetOf(text, at, needle.length),
      };
    });
}

/**
 * The commands the palette offers now. Opening the board on screen beside it needs an atlas
 * of more than one board, an atlas board on screen, and a screen wide enough for two panes.
 * Showing the boards in another language needs an atlas with a translation: one command for
 * each language but the one shown, the text as written included.
 */
export function paletteCommands(context: {
  boardCount: number;
  /** An atlas board is on screen (a pasted board has no address to open again). */
  boardOnScreen: boolean;
  twoPanes: boolean;
  /** Every language some board is translated into. */
  languages?: readonly string[];
  /** The language the boards are shown in now. */
  contentLang?: ContentLang;
}): PaletteCommand[] {
  const commands: PaletteCommand[] = [];
  if (context.boardCount >= 2 && context.boardOnScreen && context.twoPanes) {
    commands.push({
      id: "openBeside",
      title: t("palette.openBeside"),
      keywords: [t("split.openBeside"), "split", "side"],
    });
  }
  const languages = context.languages ?? [];
  if (languages.length > 0) {
    const shown = context.contentLang ?? "source";
    for (const lang of ["source", ...languages]) {
      if (lang === shown) continue;
      const name = lang === "source" ? null : languageName(lang);
      commands.push({
        id: "contentLang",
        lang,
        title:
          name === null ? t("palette.contentLangSource") : t("palette.contentLang", { lang: name }),
        keywords: [t("contentLang.label"), "language", ...(name === null ? [] : [name, lang])],
      });
    }
  }
  return commands;
}

/**
 * The palette results for a query: boards, nodes of the board on screen, the text of every
 * board, refs, commands. Case and Latin diacritics are ignored everywhere.
 */
export function searchPalette(
  query: string,
  sources: {
    atlas: AtlasIndex | null;
    nodes: readonly BoardNode[];
    commands?: readonly PaletteCommand[];
    /** The language the boards are shown in: its translations are searched beside the source. */
    contentLang?: ContentLang;
    /** The atlas board on screen, whose `nodes` are listed; its content results skip them. */
    onScreen?: { slug: string };
  },
): PaletteGroup[] {
  const needle = foldText(query.trim());
  const groups: PaletteGroup[] = [];
  const { atlas, nodes, commands = [], contentLang = "source", onScreen } = sources;
  if (atlas) {
    const boards = pick(orderedBoards(atlas), needle, (b) => [
      b.title,
      b.slug,
      ...(b.sourceTitle !== undefined ? [b.sourceTitle] : []),
    ]);
    if (boards.length > 0) {
      groups.push({
        title: t("palette.boards"),
        items: boards.map((board) => ({ type: "board", board })),
      });
    }
  }
  const found = pick(nodes, needle, (n) => [n.nodeId, n.label, n.kind]);
  if (found.length > 0) {
    groups.push({
      title: t("palette.nodes"),
      items: found.map((node) => ({ type: "node", node })),
    });
  }
  // Counted on the folded query: "á" typed with its mark apart is one letter, a lone mark none.
  if (atlas && [...needle].length >= CONTENT_MIN_QUERY) {
    const listed =
      onScreen === undefined
        ? undefined
        : { slug: onScreen.slug, nodeIds: new Set(found.map((n) => n.nodeId)) };
    const content = contentMatches(atlas, needle, contentLang, listed);
    if (content.length > 0) {
      groups.push({
        title: t("palette.content"),
        items: content.map((match) => ({ type: "content", content: match })),
      });
    }
  }
  if (atlas) {
    const refs = pick(atlas.refs, needle, (r) => [r.ref]);
    if (refs.length > 0) {
      groups.push({ title: t("palette.refs"), items: refs.map((ref) => ({ type: "ref", ref })) });
    }
  }
  const actions = pick(commands, needle, (c) => [c.title, ...c.keywords]);
  if (actions.length > 0) {
    groups.push({
      title: t("palette.commands"),
      items: actions.map((command) => ({ type: "command", command })),
    });
  }
  return groups;
}
