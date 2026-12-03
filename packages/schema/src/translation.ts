import * as z from "zod";
import { type Board, LANG_CODE, LANG_CODE_MESSAGE } from "./board.ts";
import { LIMITS } from "./limits.ts";
import { sensitiveTextKind } from "./lint-text.ts";
import { columnSlug } from "./table.ts";
import { type Issue, type Result, toIssue } from "./validate.ts";

/**
 * A translation of a board's own text, `<slug>.<lang>.json` beside `<slug>.board.json`. The
 * board stays the source of truth; a translation is for reading only. Each translated text is
 * keyed by the id of what it translates and the field's name, and carries `from`, the hash of
 * the source text it was made from, so a translation whose source text has changed since is
 * known to be stale and never shown in its place.
 *
 * Only text people wrote for the reader is translated. Quotes, paths, methods, refs and names
 * from the code (a guard's name is a function's name) never are: the schema has no field for
 * them, so a translation of one is an error, not a silent mistake.
 */
export const TRANSLATION_SCHEMA_VERSION = 1;

/** How many hex characters of the SHA-256 of the source text `from` keeps. */
export const SOURCE_HASH_LENGTH = 12;

const SOURCE_HASH = /^[0-9a-f]{12}$/;

const entryOf = (max: number) =>
  z.strictObject({
    text: z.string().min(1).max(max),
    from: z
      .string()
      .regex(
        SOURCE_HASH,
        "from must be the 12-character hash `groundboard translate pending` gives",
      ),
  });

const shortEntry = entryOf(LIMITS.shortText).optional();
const longEntry = entryOf(LIMITS.longText).optional();
const key = z.string().min(1).max(LIMITS.id);

const recordOf = <T extends z.ZodType>(value: T, max: number, what: string) =>
  z.record(key, value).refine((items) => Object.keys(items).length <= max, {
    message: `at most ${max} ${what}`,
  });

export const TranslationSchema = z.strictObject({
  schemaVersion: z.literal(TRANSLATION_SCHEMA_VERSION),
  lang: z.string().regex(LANG_CODE, LANG_CODE_MESSAGE),
  board: z.strictObject({ title: shortEntry, question: shortEntry }).optional(),
  groups: recordOf(z.strictObject({ label: shortEntry }), LIMITS.groups, "groups").optional(),
  nodes: recordOf(
    z.strictObject({
      label: longEntry,
      detail: longEntry,
      action: longEntry,
      unresolved: longEntry,
      /** Keyed by the column's slug, the one its ref `db:<table>/<column>` uses. */
      columns: recordOf(z.strictObject({ note: shortEntry }), LIMITS.columns, "columns").optional(),
    }),
    LIMITS.nodes,
    "nodes",
  ).optional(),
  edges: recordOf(
    z.strictObject({ label: longEntry, detail: longEntry }),
    LIMITS.edges,
    "edges",
  ).optional(),
  fragments: recordOf(
    z.strictObject({ label: shortEntry }),
    LIMITS.fragments,
    "fragments",
  ).optional(),
  operands: recordOf(
    z.strictObject({ guard: longEntry }),
    LIMITS.fragments * LIMITS.operandsPerFragment,
    "operands",
  ).optional(),
});

export type Translation = z.infer<typeof TranslationSchema>;
export type TranslatedEntry = { text: string; from: string };

/** Where a translatable text sits on a board, and so in a translation file. */
export type TextSlot =
  | { section: "board"; field: "title" | "question" }
  | { section: "groups"; id: string; field: "label" }
  | { section: "nodes"; id: string; field: "label" | "detail" | "action" | "unresolved" }
  | { section: "columns"; id: string; column: string; field: "note" }
  | { section: "edges"; id: string; field: "label" | "detail" }
  | { section: "fragments"; id: string; field: "label" }
  | { section: "operands"; id: string; field: "guard" };

/** One text of a board that a translation may translate. */
export interface TranslatableText {
  /** `board.title`, `nodes.<id>.label`, `nodes.<id>.columns.<column>.note`, `operands.<id>.guard`... */
  key: string;
  text: string;
  slot: TextSlot;
  /** The longest a translation of it may be: the same bound as the field it translates. */
  max: number;
}

/** The one id a translation file cannot key a text by. */
const UNKEYABLE = "__proto__";

const keyOf = (slot: TextSlot): string => {
  switch (slot.section) {
    case "board":
      return `board.${slot.field}`;
    case "columns":
      return `nodes.${slot.id}.columns.${slot.column}.${slot.field}`;
    default:
      return `${slot.section}.${slot.id}.${slot.field}`;
  }
};

/**
 * Every text of a board that a translation may translate, in board order: the title and the
 * question, group labels, node labels, details, actions and `unresolved`, column notes, edge
 * labels and details, fragment labels and operand guards. The one list every count, check and
 * translation is made from.
 */
export function translatableTexts(board: Board): TranslatableText[] {
  const out: TranslatableText[] = [];
  const add = (slot: TextSlot, text: string | undefined, max: number) => {
    if (text === undefined || text === "") return;
    // A translation file keys texts by id, and `__proto__` is no key a JSON object keeps once
    // parsed: the text of an item with that id stays in its source, not counted as missing.
    if (
      ("id" in slot && slot.id === UNKEYABLE) ||
      ("column" in slot && slot.column === UNKEYABLE)
    ) {
      return;
    }
    out.push({ key: keyOf(slot), text, slot, max });
  };
  add({ section: "board", field: "title" }, board.title, LIMITS.shortText);
  add({ section: "board", field: "question" }, board.question, LIMITS.shortText);
  for (const group of board.groups) {
    add({ section: "groups", id: group.id, field: "label" }, group.label, LIMITS.shortText);
  }
  for (const node of board.nodes) {
    for (const field of ["label", "detail", "action", "unresolved"] as const) {
      add({ section: "nodes", id: node.id, field }, node[field], LIMITS.longText);
    }
    for (const column of node.columns ?? []) {
      const slug = columnSlug(column.name);
      if (slug === null) continue;
      add(
        { section: "columns", id: node.id, column: slug, field: "note" },
        column.note,
        LIMITS.shortText,
      );
    }
  }
  for (const edge of board.edges) {
    for (const field of ["label", "detail"] as const) {
      add({ section: "edges", id: edge.id, field }, edge[field], LIMITS.longText);
    }
  }
  for (const fragment of board.fragments ?? []) {
    add(
      { section: "fragments", id: fragment.id, field: "label" },
      fragment.label,
      LIMITS.shortText,
    );
    for (const operand of fragment.operands) {
      add({ section: "operands", id: operand.id, field: "guard" }, operand.guard, LIMITS.longText);
    }
  }
  return out;
}

/**
 * The hash a translation records of its source text: the first 12 hex characters of the
 * SHA-256 of its UTF-8 bytes, not normalised. Web Crypto, so it is the same in Node and in a
 * browser.
 */
export async function sourceHash(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let hex = "";
  for (const byte of new Uint8Array(digest).subarray(0, SOURCE_HASH_LENGTH / 2)) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/** Validates an unknown value as a translation file. */
export function parseTranslation(input: unknown): Result<Translation, Issue[]> {
  const result = TranslationSchema.safeParse(input);
  if (!result.success) return { ok: false, error: result.error.issues.map(toIssue) };
  return { ok: true, value: result.data };
}

/** The entry of a translation at a slot, if it has one. */
export function translationEntry(
  translation: Translation,
  slot: TextSlot,
): TranslatedEntry | undefined {
  switch (slot.section) {
    case "board":
      return translation.board?.[slot.field];
    case "groups":
      return translation.groups?.[slot.id]?.[slot.field];
    case "nodes":
      return translation.nodes?.[slot.id]?.[slot.field];
    case "columns":
      return translation.nodes?.[slot.id]?.columns?.[slot.column]?.[slot.field];
    case "edges":
      return translation.edges?.[slot.id]?.[slot.field];
    case "fragments":
      return translation.fragments?.[slot.id]?.[slot.field];
    case "operands":
      return translation.operands?.[slot.id]?.[slot.field];
  }
}

/** Every entry a translation file holds, with its key, in file order. */
export function translationEntries(
  translation: Translation,
): Array<{ key: string; slot: TextSlot; entry: TranslatedEntry }> {
  const out: Array<{ key: string; slot: TextSlot; entry: TranslatedEntry }> = [];
  const add = (slot: TextSlot, entry: TranslatedEntry | undefined) => {
    if (entry !== undefined) out.push({ key: keyOf(slot), slot, entry });
  };
  add({ section: "board", field: "title" }, translation.board?.title);
  add({ section: "board", field: "question" }, translation.board?.question);
  for (const [id, item] of Object.entries(translation.groups ?? {})) {
    add({ section: "groups", id, field: "label" }, item.label);
  }
  for (const [id, item] of Object.entries(translation.nodes ?? {})) {
    for (const field of ["label", "detail", "action", "unresolved"] as const) {
      add({ section: "nodes", id, field }, item[field]);
    }
    for (const [column, cell] of Object.entries(item.columns ?? {})) {
      add({ section: "columns", id, column, field: "note" }, cell.note);
    }
  }
  for (const [id, item] of Object.entries(translation.edges ?? {})) {
    add({ section: "edges", id, field: "label" }, item.label);
    add({ section: "edges", id, field: "detail" }, item.detail);
  }
  for (const [id, item] of Object.entries(translation.fragments ?? {})) {
    add({ section: "fragments", id, field: "label" }, item.label);
  }
  for (const [id, item] of Object.entries(translation.operands ?? {})) {
    add({ section: "operands", id, field: "guard" }, item.guard);
  }
  return out;
}

/**
 * A translation file built from entries: keys in board order, so that writing the same
 * translation twice gives the same bytes. Entries whose key is not on the board are dropped.
 */
export function buildTranslation(
  board: Board,
  lang: string,
  entries: ReadonlyMap<string, TranslatedEntry>,
): Translation {
  const out: Translation = { schemaVersion: TRANSLATION_SCHEMA_VERSION, lang };
  for (const { key, slot } of translatableTexts(board)) {
    const entry = entries.get(key);
    if (entry === undefined) continue;
    const value = { text: entry.text, from: entry.from };
    switch (slot.section) {
      case "board":
        out.board ??= {};
        out.board[slot.field] = value;
        break;
      case "groups":
        out.groups ??= {};
        out.groups[slot.id] = { ...out.groups[slot.id], [slot.field]: value };
        break;
      case "nodes": {
        out.nodes ??= {};
        out.nodes[slot.id] = { ...out.nodes[slot.id], [slot.field]: value };
        break;
      }
      case "columns": {
        out.nodes ??= {};
        const node = out.nodes[slot.id] ?? {};
        node.columns = { ...node.columns, [slot.column]: { note: value } };
        out.nodes[slot.id] = node;
        break;
      }
      case "edges":
        out.edges ??= {};
        out.edges[slot.id] = { ...out.edges[slot.id], [slot.field]: value };
        break;
      case "fragments":
        out.fragments ??= {};
        out.fragments[slot.id] = { ...out.fragments[slot.id], [slot.field]: value };
        break;
      case "operands":
        out.operands ??= {};
        out.operands[slot.id] = { ...out.operands[slot.id], [slot.field]: value };
        break;
    }
  }
  return out;
}

/** Whether the translation of one text is current, out of date, or absent. */
export type TranslationState = "fresh" | "stale" | "missing";

export interface TranslationCoverage {
  total: number;
  fresh: number;
  stale: number;
  missing: number;
}

export interface ResolvedTranslation {
  lang: string;
  /**
   * A copy of the board with every text that has a current translation replaced by it. A text
   * whose translation is missing or out of date keeps its source.
   */
  board: Board;
  /** The current translations only, by key. */
  texts: Record<string, string>;
  /** The state of each translatable text, by key. */
  states: Record<string, TranslationState>;
  coverage: TranslationCoverage;
  /** Keys the file translates that are no longer on the board. */
  orphans: string[];
  staleKeys: string[];
  missingKeys: string[];
}

function setText(board: Board, slot: TextSlot, text: string): void {
  switch (slot.section) {
    case "board":
      board[slot.field] = text;
      return;
    case "groups": {
      const group = board.groups.find((g) => g.id === slot.id);
      if (group) group.label = text;
      return;
    }
    case "nodes": {
      const node = board.nodes.find((n) => n.id === slot.id);
      if (node) node[slot.field] = text;
      return;
    }
    case "columns": {
      const node = board.nodes.find((n) => n.id === slot.id);
      const column = node?.columns?.find((c) => columnSlug(c.name) === slot.column);
      if (column) column.note = text;
      return;
    }
    case "edges": {
      const edge = board.edges.find((e) => e.id === slot.id);
      if (edge) edge[slot.field] = text;
      return;
    }
    case "fragments": {
      const fragment = board.fragments?.find((f) => f.id === slot.id);
      if (fragment) fragment.label = text;
      return;
    }
    case "operands": {
      for (const fragment of board.fragments ?? []) {
        const operand = fragment.operands.find((o) => o.id === slot.id);
        if (operand) operand.guard = text;
      }
      return;
    }
  }
}

/**
 * Applies a translation to a board: each text whose translation was made from the text the
 * board holds now is replaced; a text with no translation, or whose source changed since its
 * translation was made, keeps its source. A translation equal to its source still counts as
 * current: it says the text was looked at and needs no change (a proper name).
 */
export async function resolveTranslation(
  board: Board,
  translation: Translation,
): Promise<ResolvedTranslation> {
  const translated = structuredClone(board);
  const texts: Record<string, string> = {};
  const states: Record<string, TranslationState> = {};
  const staleKeys: string[] = [];
  const missingKeys: string[] = [];
  const onBoard = translatableTexts(board);
  const hashes = await Promise.all(onBoard.map((t) => sourceHash(t.text)));
  onBoard.forEach((item, i) => {
    const entry = translationEntry(translation, item.slot);
    if (entry === undefined) {
      states[item.key] = "missing";
      missingKeys.push(item.key);
      return;
    }
    if (entry.from !== hashes[i]) {
      states[item.key] = "stale";
      staleKeys.push(item.key);
      return;
    }
    states[item.key] = "fresh";
    texts[item.key] = entry.text;
    setText(translated, item.slot, entry.text);
  });
  const keys = new Set(onBoard.map((t) => t.key));
  const orphans = translationEntries(translation)
    .map((e) => e.key)
    .filter((k) => !keys.has(k));
  return {
    lang: translation.lang,
    board: translated,
    texts,
    states,
    coverage: {
      total: onBoard.length,
      fresh: Object.keys(texts).length,
      stale: staleKeys.length,
      missing: missingKeys.length,
    },
    orphans,
    staleKeys,
    missingKeys,
  };
}

/**
 * Warnings for translated text that looks like an email, a phone or card number, an absolute
 * local path or a secret. Translations are committed beside their boards, so they follow the
 * board's rule.
 */
export function lintTranslationText(translation: Translation): string[] {
  const warnings: string[] = [];
  for (const { key, entry } of translationEntries(translation)) {
    const what = sensitiveTextKind(entry.text);
    if (what !== undefined) {
      warnings.push(
        `${key} looks like it contains ${what}; translations are committed, so replace real data with a placeholder`,
      );
    }
  }
  return warnings;
}

/** JSON Schema (draft 2020-12) for a translation file, for an editor or a client writing one. */
export function translationJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(TranslationSchema, { io: "input", target: "draft-2020-12" });
  return {
    $schema: schema.$schema,
    title: "groundboard board translation",
    description:
      "A translation of a board's own text, `<slug>.<lang>.json` beside `<slug>.board.json`. " +
      "Entries are keyed by the id of what they translate (nodes, edges, groups, fragments, operands; " +
      "a column by its slug) and the field's name. `from` is the hash of the source text the " +
      "translation was made from, as `groundboard translate pending` gives it; never compute it by hand.",
    ...Object.fromEntries(Object.entries(schema).filter(([k]) => k !== "$schema")),
  };
}
