import type { Board, BoardNode } from "./board.ts";
import { LIMITS } from "./limits.ts";
import { messageOrder, operandRuns } from "./sequence.ts";
import { columnSlug } from "./table.ts";
import { type ResolvedTranslation, translatableTexts } from "./translation.ts";

/**
 * The text of a board a reader can search for from the viewer's palette, grouped by where a
 * match takes them: a node, a message of a sequence board, or the board as a whole. Built by
 * the atlas index (`serve --atlas`, `groundboard export`) and by the viewer's own index of the
 * boards it opened from files, so every one of them finds the same things.
 */

/** One place a search can land on, with all of its searchable text. */
export interface SearchEntry {
  /** The node (or message) to select when the board opens; absent for the board as a whole. */
  nodeId?: string;
  /** The source texts of the place, one per line, without duplicates. */
  text: string;
  /**
   * The current translations of the translatable part of `text`, by language, one per line.
   * Absent when no language translates any of it.
   */
  texts?: Record<string, string>;
}

export interface SearchLimits {
  /** Characters kept of one text: longer ones are cut. */
  pieceChars: number;
  /** Characters of one board's text, per language; entries past it are left out. */
  boardChars: number;
}

/**
 * The bounds the atlas index applies. `boardChars` is above the largest board of the repository's
 * example atlas, so none of those is cut.
 */
export const SEARCH_LIMITS: SearchLimits = {
  pieceChars: LIMITS.shortText,
  boardChars: 32_000,
};

/** One searchable text: where it leads, and the translation key it has, if any. */
interface Piece {
  target: string | undefined;
  text: string;
  key?: string;
}

/** Cuts a text to `max` UTF-16 units without leaving half of a surrogate pair at the end. */
export function cutSearchText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

function nodePieces(node: BoardNode, add: (text: string | undefined, key?: string) => void): void {
  add(node.label, `nodes.${node.id}.label`);
  add(node.detail, `nodes.${node.id}.detail`);
  add(node.action, `nodes.${node.id}.action`);
  add(node.unresolved, `nodes.${node.id}.unresolved`);
  add(node.ref);
  if (node.method !== undefined || node.path !== undefined) {
    add([node.method, node.path].filter((v) => v !== undefined).join(" "));
  }
  add(node.pathPrefix);
  for (const guard of node.guards ?? []) add(guard.name);
  if (node.trigger !== undefined) {
    add(node.trigger.schedule);
    add(node.trigger.queue);
    add(node.trigger.event);
  }
  for (const column of node.columns ?? []) {
    add([column.name, column.type].filter((v) => v !== undefined).join(" "));
    const slug = columnSlug(column.name);
    add(column.note, slug === null ? undefined : `nodes.${node.id}.columns.${slug}.note`);
  }
}

/** Every searchable text of a board in board order, with where each one leads. */
function boardPieces(board: Board): Piece[] {
  const pieces: Piece[] = [];
  const at =
    (target: string | undefined) =>
    (text: string | undefined, key?: string): void => {
      if (text === undefined || text.trim() === "") return;
      pieces.push({ target, text, ...(key !== undefined ? { key } : {}) });
    };
  const onBoard = at(undefined);
  onBoard(board.question, "board.question");
  for (const group of board.groups) onBoard(group.label, `groups.${group.id}.label`);
  for (const node of board.nodes) nodePieces(node, at(node.id));
  for (const edge of board.edges) {
    const add = at(edge.kind === "message" ? edge.id : edge.from);
    add(edge.label, `edges.${edge.id}.label`);
    add(edge.detail, `edges.${edge.id}.detail`);
    if (edge.kind === "message") add(edge.ref);
  }
  const fragments = board.fragments ?? [];
  if (fragments.length > 0) {
    const messages = messageOrder(board.edges);
    const runs = operandRuns(board.edges, fragments);
    const firstMessage = (positions: number[]): string | undefined =>
      positions.length === 0 ? undefined : messages[Math.min(...positions)]?.id;
    for (const fragment of fragments) {
      const all = fragment.operands.flatMap((o) => runs.get(o.id) ?? []);
      at(firstMessage(all))(fragment.label, `fragments.${fragment.id}.label`);
      for (const operand of fragment.operands) {
        at(firstMessage(runs.get(operand.id) ?? []))(operand.guard, `operands.${operand.id}.guard`);
      }
    }
  }
  return pieces;
}

/** Joins pieces into entries by target, in first-seen order, within the board's budget. */
function collect(
  pieces: ReadonlyArray<{ target: string | undefined; text: string }>,
  limits: SearchLimits,
): { byTarget: Map<string | undefined, string[]>; truncated: boolean } {
  const byTarget = new Map<string | undefined, string[]>();
  let used = 0;
  for (const piece of pieces) {
    const text = cutSearchText(piece.text.trim(), limits.pieceChars);
    const lines = byTarget.get(piece.target);
    if (lines?.includes(text)) continue;
    const cost = text.length + (lines === undefined ? 0 : 1);
    if (used + cost > limits.boardChars) return { byTarget, truncated: true };
    used += cost;
    if (lines === undefined) byTarget.set(piece.target, [text]);
    else lines.push(text);
  }
  return { byTarget, truncated: false };
}

/**
 * The searchable text of a board, one entry per place a match leads to, in board order:
 *
 * - a node's label, detail, action and `unresolved`, its ref, an endpoint's method and path, a
 *   resource's path prefix, guard names, a job's schedule, queue and event, and each column's
 *   name, type and note lead to the node;
 * - a message's label, detail and ref lead to the message; any other edge's lead to its `from`;
 * - a fragment's label and an operand's guard lead to its first message, or to the board when it
 *   has none;
 * - the question and group labels lead to the board. The title is left out: the palette finds
 *   boards by title already.
 *
 * With translations, each entry also gets the current (`fresh`) translations of its texts by
 * language; a stale translation is never drawn in place of its source, so it is not searched.
 * Each text is cut at `pieceChars`, and once a board's text reaches `boardChars` (counted per
 * language) the remaining entries are left out and `truncated` is set.
 */
export function boardSearchEntries(
  board: Board,
  translations: ReadonlyArray<{ lang: string; resolved: ResolvedTranslation }> = [],
  limits: SearchLimits = SEARCH_LIMITS,
): { entries: SearchEntry[]; truncated: boolean } {
  const pieces = boardPieces(board);
  const source = collect(pieces, limits);
  let truncated = source.truncated;
  const translatable = new Set(translatableTexts(board).map((t) => t.key));
  const translated = new Map<string | undefined, Record<string, string>>();
  for (const { lang, resolved } of translations) {
    const own: Array<{ target: string | undefined; text: string }> = [];
    for (const piece of pieces) {
      if (piece.key === undefined || !translatable.has(piece.key)) continue;
      if (resolved.states[piece.key] !== "fresh") continue;
      const text = resolved.texts[piece.key];
      if (text !== undefined && text.trim() !== "") own.push({ target: piece.target, text });
    }
    const collected = collect(own, limits);
    if (collected.truncated) truncated = true;
    for (const [target, lines] of collected.byTarget) {
      // Only for places the source text kept, so a cut board has no translation-only entries.
      if (!source.byTarget.has(target)) continue;
      translated.set(target, { ...translated.get(target), [lang]: lines.join("\n") });
    }
  }
  const entries: SearchEntry[] = [];
  for (const [target, lines] of source.byTarget) {
    const texts = translated.get(target);
    entries.push({
      ...(target !== undefined ? { nodeId: target } : {}),
      text: lines.join("\n"),
      ...(texts !== undefined ? { texts } : {}),
    });
  }
  return { entries, truncated };
}
