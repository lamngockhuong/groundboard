import type { BoardWords } from "@groundboard/layout/board-words";
import { relabelLayout, type TextOverflow } from "@groundboard/layout/relabel";
import type { LaidOutBoard } from "@groundboard/layout/types";
import { type Board, columnSlug, type ResolvedTranslation } from "@groundboard/schema";
import type { ExcalidrawElement, ExcalidrawScene } from "./elements.ts";
import { REFERENCE_PREFIX, referenceCaption } from "./references.ts";
import { type RenderOptions, renderExcalidraw } from "./render.ts";

export interface TranslationInput {
  /** The board as laid out, its overlay applied: the layout the source scene was drawn from. */
  laidOut: LaidOutBoard;
  /** The source board. */
  board: Board;
  /** The scene drawn from `laidOut` and `board` with `options`. */
  scene: ExcalidrawScene;
  /** The board's translation into one language, resolved against `board`. */
  resolved: ResolvedTranslation;
  words: BoardWords;
  /** The options the source scene was drawn with. */
  options?: RenderOptions;
}

/**
 * A translation of a board as a patch of its source scene: the elements that differ, to be put
 * in place of the source's elements of the same id. Images never differ, so the scene's files
 * are not repeated.
 */
export interface TranslatedScene {
  elements: ExcalidrawElement[];
  overflow: TextOverflow[];
  /**
   * The items none of whose texts is translated, keyed as a reader's selection names them:
   * `node:<id>`, `edge:<id>`, `operand:<id>`, `column:<table>/<column>`, `group:<id>`. Their
   * elements carry no state, so an untranslated board's patch is not its whole scene again.
   */
  untranslated: string[];
}

type Data = Record<string, unknown>;

/**
 * Draws a translation of a board without laying it out again: its text put into the source's
 * layout (`relabelLayout`), drawn with the language's words, and compared with the source scene
 * element by element. Every element that carries a claim also carries, under
 * `customData.groundboard.translation`, whether each of its texts is a current translation
 * (`fresh`), or the source because the translation is out of date (`stale`) or absent
 * (`missing`).
 *
 * Throws when the two scenes differ in more than text: another set of ids, or a shape that moved
 * or changed size. Then the translation would not keep the layout, and a wrong drawing is worse
 * than none.
 */
export function renderTranslation(input: TranslationInput): TranslatedScene {
  const { laidOut, board, scene, resolved, words } = input;
  const options = input.options ?? {};
  const referenceCaptions =
    options.references === undefined
      ? undefined
      : new Map([...options.references].map(([id, image]) => [id, referenceCaption(image, words)]));
  const relabelled = relabelLayout({
    laidOut,
    source: board,
    translated: resolved.board,
    words,
    ...(referenceCaptions ? { referenceCaptions } : {}),
  });
  const translated = renderExcalidraw(relabelled.laidOut, resolved.board, { ...options, words });
  const states = translationStates(resolved);
  const before = new Map(scene.elements.map((e) => [e.id, e]));
  const elements: ExcalidrawElement[] = [];
  const untranslated = new Set<string>();
  for (const element of translated.elements) {
    const source = before.get(element.id);
    if (source === undefined) {
      throw new Error(`translated scene has element ${element.id}, which the source scene lacks`);
    }
    const mark = markTranslation(element, states);
    if (mark.untranslated !== undefined) untranslated.add(mark.untranslated);
    const marked = pinReferenceTag(mark.element, source);
    checkSameShape(source, marked);
    if (JSON.stringify(source) !== JSON.stringify(marked)) elements.push(marked);
  }
  if (translated.elements.length !== scene.elements.length) {
    const ids = new Set(translated.elements.map((e) => e.id));
    const missing = scene.elements.find((e) => !ids.has(e.id));
    throw new Error(`translated scene lacks element ${missing?.id ?? "?"} of the source scene`);
  }
  return { elements, overflow: relabelled.overflow, untranslated: [...untranslated] };
}

/** What the state of each text of a translation is, by what the scene's custom data names. */
function translationStates(resolved: ResolvedTranslation) {
  const state = (key: string) => resolved.states[key];
  const pick = (prefix: string, fields: readonly string[]) => {
    const out: Record<string, string> = {};
    for (const field of fields) {
      const value = state(`${prefix}.${field}`);
      if (value !== undefined) out[field] = value;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };
  return {
    node: (id: string) => pick(`nodes.${id}`, ["label", "detail", "action", "unresolved"]),
    column: (tableId: string, column: string) => {
      const slug = columnSlug(column);
      const value = slug === null ? undefined : state(`nodes.${tableId}.columns.${slug}.note`);
      return value === undefined ? undefined : { detail: value };
    },
    edge: (id: string) => pick(`edges.${id}`, ["label", "detail"]),
    group: (id: string) => pick(`groups.${id}`, ["label"]),
    operand: (fragmentId: string, operandId: string) => {
      const guard = state(`operands.${operandId}.guard`);
      const label = state(`fragments.${fragmentId}.label`);
      const out: Record<string, string> = {};
      if (guard !== undefined) out.guard = guard;
      if (label !== undefined) out.label = label;
      return Object.keys(out).length > 0 ? out : undefined;
    },
    title: () => pick("board", ["title", "question"]),
  };
}

/**
 * The element with the states of the texts it carries, when any of them is translated, current
 * or out of date. An element whose texts are all missing is left as the source drew it, and the
 * item it belongs to is named instead.
 */
function markTranslation(
  element: ExcalidrawElement,
  states: ReturnType<typeof translationStates>,
): { element: ExcalidrawElement; untranslated?: string } {
  const data = (element.customData as Data | undefined)?.groundboard as Data | undefined;
  let translation: Record<string, string> | undefined;
  let item: string | undefined;
  if (element.id === "title") translation = states.title();
  else if (data === undefined) return { element };
  else if (typeof data.operandId === "string" && typeof data.fragmentId === "string") {
    translation = states.operand(data.fragmentId, data.operandId);
    item = `operand:${data.operandId}`;
  } else if (typeof data.edgeId === "string") {
    translation = states.edge(data.edgeId);
    item = `edge:${data.edgeId}`;
  } else if (typeof data.nodeId === "string" && typeof data.column === "string") {
    translation = states.column(data.nodeId, data.column);
    item = `column:${data.nodeId}/${data.column}`;
  } else if (typeof data.nodeId === "string" && data.kind !== "ref") {
    translation = states.node(data.nodeId);
    item = `node:${data.nodeId}`;
  } else if (typeof data.groupId === "string") {
    translation = states.group(data.groupId);
    item = `group:${data.groupId}`;
  }
  if (translation === undefined) return { element };
  if (Object.values(translation).every((state) => state === "missing")) {
    return item === undefined ? { element } : { element, untranslated: item };
  }
  const customData = (element.customData ?? {}) as Data;
  return {
    element: {
      ...element,
      customData: {
        ...customData,
        groundboard: { ...(customData.groundboard as Data), translation },
      },
    } as ExcalidrawElement,
  };
}

/**
 * A numbered tag copied onto a frame's Figma image sits where the source put it. The renderer
 * places it from the right edge of a text or link's text, which a translation makes wider or
 * narrower, but the image under it did not change.
 */
function pinReferenceTag(element: ExcalidrawElement, source: ExcalidrawElement): ExcalidrawElement {
  if (!element.id.startsWith(REFERENCE_PREFIX) || !element.id.includes("/tag/")) return element;
  return { ...element, x: source.x, y: source.y };
}

/** Ids whose geometry follows their text: the title block, the legend, a link's underline, a label's backdrop. */
/**
 * Elements a translation may place or size anew besides text: the title and legend, sized to
 * their words, and a link's underline or a text's backdrop, which follow the text.
 */
export const TEXT_SIZED = /^(?:title|legend)|\/underline$|\/backdrop$/;
const GEOMETRY = ["x", "y", "width", "height", "angle", "points"] as const;

function checkSameShape(source: ExcalidrawElement, translated: ExcalidrawElement): void {
  if (source.type !== translated.type) {
    throw new Error(
      `element ${source.id} is a ${source.type}, its translation a ${translated.type}`,
    );
  }
  if (source.type === "text" || TEXT_SIZED.test(source.id)) return;
  const a = source as unknown as Data;
  const b = translated as unknown as Data;
  for (const key of GEOMETRY) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
      throw new Error(`element ${source.id} changed its ${key} in translation`);
    }
  }
}
