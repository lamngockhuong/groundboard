import type { AtlasBoard, AtlasIndex, AtlasRef } from "./api.ts";
import { orderedBoards } from "./atlas-nav.ts";
import { type ContentLang, languageName } from "./content-lang.ts";
import { t } from "./i18n.ts";
import type { BoardNode } from "./sources.ts";

/** At most this many results per group. */
export const PALETTE_LIMIT = 8;

/** Something the viewer does, rather than a place to go. */
export type PaletteCommand = {
  title: string;
  /** Other words it is found by. */
  keywords: string[];
} & ({ id: "openBeside" } | { id: "contentLang"; lang: ContentLang });

export type PaletteItem =
  | { type: "board"; board: AtlasBoard }
  | { type: "node"; node: BoardNode }
  | { type: "ref"; ref: AtlasRef }
  | { type: "command"; command: PaletteCommand };

export interface PaletteGroup {
  title: string;
  items: PaletteItem[];
}

/**
 * How well `fields` match the needle: 0 when one starts with it, 1 when one contains it,
 * null when none does. A blank needle matches everything equally.
 */
function rank(needle: string, fields: readonly string[]): number | null {
  if (needle === "") return 0;
  let best: number | null = null;
  for (const field of fields) {
    const text = field.toLowerCase();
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

/** The palette results for a query: boards, nodes of the board on screen, refs, commands. */
export function searchPalette(
  query: string,
  sources: {
    atlas: AtlasIndex | null;
    nodes: readonly BoardNode[];
    commands?: readonly PaletteCommand[];
  },
): PaletteGroup[] {
  const needle = query.trim().toLowerCase();
  const groups: PaletteGroup[] = [];
  const { atlas, nodes, commands = [] } = sources;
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
