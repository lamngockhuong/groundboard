import { TEXT_SIZED } from "@groundboard/render-excalidraw";
import { useSyncExternalStore } from "react";
import type { AtlasBoard, AtlasIndex } from "./api.ts";
import { LOCALES, type Locale } from "./i18n.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The language the boards' own text is shown in: "source" for the text as written, or the code
 * of a language some board has a translation into. Apart from the interface language: a reader
 * may read Japanese boards with a Vietnamese interface.
 */
export type ContentLang = "source" | (string & {});

/** How much of a board's text a translation has, as the server counted it. */
export interface TranslationCoverage {
  total: number;
  fresh: number;
  stale: number;
  missing: number;
}

/** A translated text drawn beyond the room its source had. */
export interface TextOverflow {
  id: string;
  part: string;
}

/**
 * A board's translation into one language, as the server drew it: elements to put in place of
 * the source scene's elements of the same id.
 */
export interface BoardTranslation {
  elements: readonly unknown[];
  coverage: TranslationCoverage;
  overflow: TextOverflow[];
  /** Items none of whose texts is translated (`node:<id>`, `edge:<id>`...): left unmarked. */
  untranslated: readonly string[];
}

/** Whether a text on an element is a current translation, out of date, or not translated. */
export type TranslationState = "fresh" | "stale" | "missing";

const LANG_CODE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
export const isLangCode = (value: unknown): value is string =>
  typeof value === "string" && LANG_CODE.test(value);

const count = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;

export function toCoverage(value: unknown): TranslationCoverage {
  const c = isRecord(value) ? value : {};
  return {
    total: count(c.total),
    fresh: count(c.fresh),
    stale: count(c.stale),
    missing: count(c.missing),
  };
}

/**
 * Reads the `translations` of a board's response defensively: a language whose code or patch is
 * malformed is left out, and so is every element that is not an object with a string id.
 */
export function toBoardTranslations(
  value: unknown,
  checked: (elements: unknown[]) => readonly unknown[] = (elements) => elements,
): Record<string, BoardTranslation> {
  if (!isRecord(value)) return {};
  const out: Record<string, BoardTranslation> = {};
  for (const [lang, entry] of Object.entries(value)) {
    if (!isLangCode(lang) || !isRecord(entry) || !Array.isArray(entry.elements)) continue;
    out[lang] = {
      elements: checked(entry.elements.filter((e) => isRecord(e) && typeof e.id === "string")),
      coverage: toCoverage(entry.coverage),
      overflow: Array.isArray(entry.overflow)
        ? entry.overflow
            .filter(isRecord)
            .filter((o) => typeof o.id === "string" && typeof o.part === "string")
            .map((o) => ({ id: o.id as string, part: o.part as string }))
        : [],
      untranslated: Array.isArray(entry.untranslated)
        ? entry.untranslated.filter((key): key is string => typeof key === "string")
        : [],
    };
  }
  return out;
}

/** A scene's elements with each one a patch gives put in its place, by id; the rest as they are. */
export function applyPatch<T extends { id: string }>(
  elements: readonly T[],
  patch: readonly unknown[],
): T[] {
  if (patch.length === 0) return [...elements];
  const byId = new Map(
    patch.filter((e): e is T => isRecord(e) && typeof e.id === "string").map((e) => [e.id, e]),
  );
  return elements.map((e) => byId.get(e.id) ?? e);
}

/** The states of the texts an element carries, as the server marked them; empty when none. */
export function translationStates(element: {
  customData?: Record<string, unknown> | null;
}): Record<string, TranslationState> {
  const data = element.customData?.groundboard;
  const marks = isRecord(data) ? data.translation : undefined;
  if (!isRecord(marks)) return {};
  const out: Record<string, TranslationState> = {};
  for (const [field, state] of Object.entries(marks)) {
    if (state === "fresh" || state === "stale" || state === "missing") out[field] = state;
  }
  return out;
}

/** A language's name in that language (日本語, Tiếng Việt), so a reader finds their own. */
export function languageName(code: string): string {
  const known = LOCALES.find((l) => l.id === code);
  if (known) return known.label;
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    // An engine without the language: its code says enough.
  }
  return code;
}

/**
 * The language to show when the reader has not picked one that still applies: what they picked
 * when the atlas has it (or "source"), else the interface language when the atlas has a
 * translation into it, else the text as written.
 */
export function resolveContentLang(
  stored: string | null,
  locale: Locale,
  languages: readonly string[],
): ContentLang {
  if (stored === "source") return "source";
  if (stored !== null && languages.includes(stored)) return stored;
  if (languages.includes(locale)) return locale;
  return "source";
}

/** The title of a board in a language: its current translation's, else the title as written. */
export function boardTitleIn(board: AtlasBoard, lang: ContentLang): string {
  if (lang === "source") return board.title;
  return board.translations?.[lang]?.title ?? board.title;
}

/**
 * The atlas as the reader sees it in a language: each board's title and each ref's label in
 * that language where a current translation gives one. `sourceTitle` keeps the title as written,
 * so a search still finds a board by it. The same object when nothing is translated.
 */
export function atlasIn(atlas: AtlasIndex | null, lang: ContentLang): AtlasIndex | null {
  if (atlas === null || lang === "source") return atlas;
  if (!atlas.boards.some((b) => b.translations?.[lang] !== undefined)) return atlas;
  return {
    ...atlas,
    boards: atlas.boards.map((board) => {
      const title = boardTitleIn(board, lang);
      return title === board.title ? board : { ...board, title, sourceTitle: board.title };
    }),
    refs: atlas.refs.map((ref) =>
      ref.definedIn.some((p) => p.labels?.[lang] !== undefined)
        ? {
            ...ref,
            definedIn: ref.definedIn.map((p) => {
              const label = p.labels?.[lang];
              return label === undefined ? p : { ...p, label };
            }),
          }
        : ref,
    ),
  };
}

/** How much of the atlas a language covers: every board's counts added up. */
export function atlasCoverage(
  atlas: AtlasIndex,
  lang: string,
): TranslationCoverage & {
  /** Boards with at least one translation out of date. */
  staleBoards: string[];
  /** Boards with no translation into the language at all. */
  untranslated: number;
} {
  const sum = { total: 0, fresh: 0, stale: 0, missing: 0 };
  const staleBoards: string[] = [];
  let untranslated = 0;
  for (const board of atlas.boards) {
    if (board.status === "invalid" || board.lang === lang) continue;
    const coverage = board.translations?.[lang]?.coverage;
    if (coverage === undefined) {
      untranslated++;
      continue;
    }
    sum.total += coverage.total;
    sum.fresh += coverage.fresh;
    sum.stale += coverage.stale;
    sum.missing += coverage.missing;
    if (coverage.stale > 0) staleBoards.push(board.slug);
  }
  return { ...sum, staleBoards, untranslated };
}

// --- The reader's choice, kept in this browser ---------------------------------------------

const CONTENT_LANG_KEY = "groundboard.contentLang";

/** The language the reader picked last, or null when none is stored or storage is blocked. */
export function readContentLangPreference(): string | null {
  try {
    const stored = localStorage.getItem(CONTENT_LANG_KEY);
    return stored === "source" || isLangCode(stored) ? stored : null;
  } catch {
    return null;
  }
}

let picked: string | null = readContentLangPreference();
const listeners = new Set<() => void>();

/** Picks the language boards are shown in, and keeps it for the next visit when storage allows. */
export function setContentLangPreference(lang: ContentLang): void {
  picked = lang;
  try {
    localStorage.setItem(CONTENT_LANG_KEY, lang);
  } catch {
    // Storage is blocked; the choice lasts for this page.
  }
  for (const listener of listeners) listener();
}

/** The language the reader picked, followed as it changes; null until they pick one. */
export function useContentLangPreference(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => picked,
    () => picked,
  );
}

// --- Showing a language on the canvas ------------------------------------------------------

/**
 * What a canvas element keeps when its content changes language: whether it is shown (a hidden
 * layer, a hidden design image), whether edit mode locked it, the reading font the reader
 * picked, and Excalidraw's own bookkeeping.
 */
const KEPT = new Set([
  "isDeleted",
  "locked",
  "fontFamily",
  "version",
  "versionNonce",
  "updated",
  "index",
  "seed",
]);

/** What a language changes on an element that is not text: its custom data and a frame's name. */
const CONTENT_KEYS = new Set(["customData", "name"]);

/**
 * The canvas elements with the content of `target` (the source scene, or it patched into a
 * language) copied onto each element of the same id: text, and the size and place of text and of
 * what follows text (`TEXT_SIZED`), custom data, frame names. A box the reader moved stays where
 * it is. With `all`, every key is copied, geometry included: discarding changes puts the scene
 * back as it was drawn. Each element changed gets a new version, so Excalidraw draws it again;
 * the same array when nothing changed.
 */
export function withContentOf<T extends { id: string }>(
  current: readonly T[],
  target: readonly { id: string }[],
  options: { all?: boolean } = {},
): readonly T[] {
  const byId = new Map(target.map((e) => [e.id, e as Record<string, unknown>]));
  let changed = false;
  const out = current.map((element) => {
    const source = byId.get(element.id);
    if (source === undefined) return element;
    const was = element as unknown as Record<string, unknown>;
    const whole = options.all === true || was.type === "text" || TEXT_SIZED.test(element.id);
    let next: Record<string, unknown> | null = null;
    for (const [key, value] of Object.entries(source)) {
      if (KEPT.has(key) || (!whole && !CONTENT_KEYS.has(key))) continue;
      if (JSON.stringify(was[key]) === JSON.stringify(value)) continue;
      next ??= { ...was };
      next[key] = value;
    }
    if (next === null) return element;
    changed = true;
    next.version = (typeof was.version === "number" ? was.version : 1) + 1;
    next.versionNonce = Math.floor(Math.random() * 2 ** 31);
    return next as unknown as T;
  });
  return changed ? out : current;
}

/**
 * The option the board's language picker shows: the language chosen when the picker lists it,
 * otherwise the original. The board's own language is not listed (its original is that text),
 * so choosing it shows the original.
 */
export function pickerValue(
  contentLang: ContentLang,
  languages: readonly string[],
  sourceLang: string | undefined,
): string {
  return contentLang !== sourceLang && languages.includes(contentLang) ? contentLang : "source";
}

/** How a translation names the item a selected node, arrow, operand or column belongs to. */
function itemKey(citation: {
  nodeId: string;
  edgeId?: string;
  operandId?: string;
  column?: string;
}): string {
  if (citation.edgeId !== undefined) return `edge:${citation.edgeId}`;
  if (citation.operandId !== undefined) return `operand:${citation.operandId}`;
  if (citation.column !== undefined) return `column:${citation.nodeId}/${citation.column}`;
  return `node:${citation.nodeId}`;
}

/**
 * Shown in a language: the selected items none of whose texts is translated say so. Their
 * elements carry no state, to keep the translation's patch small.
 */
export function withUntranslated<
  T extends {
    nodeId: string;
    edgeId?: string;
    operandId?: string;
    column?: string;
    translation?: Record<string, TranslationState>;
  },
>(citations: T[], untranslated: readonly string[]): T[] {
  if (untranslated.length === 0) return citations;
  const keys = new Set(untranslated);
  return citations.map((c) =>
    c.translation === undefined && keys.has(itemKey(c))
      ? { ...c, translation: { label: "missing" } }
      : c,
  );
}

/** The texts of a selected node or arrow that a translation may change, as the panel shows them. */
export interface OriginalTexts {
  label?: string;
  detail?: string;
  action?: string;
  unresolved?: string;
  guard?: string;
}

const ORIGINAL_FIELDS = ["label", "detail", "action", "unresolved", "guard"] as const;

/**
 * Each citation read from the canvas in a language, with the texts the source scene gives the
 * same node, arrow or operand where they differ: the "source text" the panel keeps one click
 * away. A citation with no counterpart, or whose texts are all the same, is left as it is.
 */
export function withOriginals<
  C extends OriginalTexts & { nodeId: string; edgeId?: string; operandId?: string },
>(shown: readonly C[], source: readonly C[]): Array<C & { original?: OriginalTexts }> {
  const keyOf = (c: C) =>
    c.edgeId !== undefined
      ? `edge:${c.edgeId}`
      : c.operandId !== undefined
        ? `operand:${c.operandId}`
        : `node:${c.nodeId}`;
  const sources = new Map(source.map((c) => [keyOf(c), c]));
  return shown.map((citation) => {
    const from = sources.get(keyOf(citation));
    if (from === undefined) return citation;
    const original: OriginalTexts = {};
    for (const field of ORIGINAL_FIELDS) {
      const text = from[field];
      if (text !== undefined && text !== citation[field]) original[field] = text;
    }
    return Object.keys(original).length > 0 ? { ...citation, original } : citation;
  });
}
