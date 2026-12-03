import { readFileSync } from "node:fs";
import path from "node:path";
import { applyOverlay, BOARD_WORDS, layoutBoard } from "@groundboard/layout";
import {
  type Board,
  buildTranslation,
  parseBoard,
  parseOverlay,
  resolveTranslation,
  sourceHash,
  type TranslatedEntry,
  translatableTexts,
} from "@groundboard/schema";
import { describe, expect, it } from "vitest";
import type { ExcalidrawElement, TextElement } from "./elements.ts";
import { renderExcalidraw } from "./render.ts";
import { renderTranslation } from "./translate.ts";

const atlas = path.resolve(import.meta.dirname, "../../../examples/fixtures/.groundboard");
const FIXTURES = [
  "checkout-payment",
  "order-lifecycle",
  "overview-web",
  "web--account",
  "web--checkout",
  "api--orders",
  "overview-db",
  "overview-batch",
  "place-order-handler",
];

function load(slug: string): Board {
  const parsed = parseBoard(
    JSON.parse(readFileSync(path.join(atlas, `${slug}.board.json`), "utf8")),
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
  return parsed.value;
}

/** A translation of every text of a board for which `translate` gives one. */
async function translation(
  board: Board,
  lang: string,
  translate: (text: string, key: string) => string | undefined,
) {
  const entries = new Map<string, TranslatedEntry>();
  for (const item of translatableTexts(board)) {
    const text = translate(item.text, item.key);
    if (text !== undefined) entries.set(item.key, { text, from: await sourceHash(item.text) });
  }
  return buildTranslation(board, lang, entries);
}

async function draw(slug: string, overlay?: unknown) {
  const board = load(slug);
  let laidOut = await layoutBoard(board);
  let notes: Parameters<typeof renderExcalidraw>[2] = {};
  if (overlay !== undefined) {
    const parsed = parseOverlay(overlay);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const applied = applyOverlay(laidOut, board, parsed.value);
    laidOut = applied.laidOut;
    notes = { notes: applied.notes };
  }
  const scene = renderExcalidraw(laidOut, board, notes);
  return { board, laidOut, scene, options: notes };
}

/** The source scene with a patch put in place of the elements of the same id. */
function patched(elements: ExcalidrawElement[], patch: ExcalidrawElement[]) {
  const byId = new Map(patch.map((e) => [e.id, e]));
  return elements.map((e) => byId.get(e.id) ?? e);
}

const data = (e: ExcalidrawElement) =>
  (e.customData as { groundboard?: Record<string, unknown> } | undefined)?.groundboard;

describe.each(FIXTURES)("renderTranslation(%s)", (slug) => {
  it("patches text, custom data and frame names only", async () => {
    const { board, laidOut, scene, options } = await draw(slug);
    const resolved = await resolveTranslation(
      board,
      await translation(board, "ja", (text) => `訳 ${text}`),
    );
    const { elements } = renderTranslation({
      laidOut,
      board,
      scene,
      resolved,
      words: BOARD_WORDS.ja,
      options,
    });
    expect(elements.length).toBeGreaterThan(0);
    const before = new Map(scene.elements.map((e) => [e.id, e]));
    for (const el of elements) {
      const source = before.get(el.id) as ExcalidrawElement;
      expect(source, el.id).toBeDefined();
      if (el.type === "text" || /^(?:title|legend)|\/underline$|\/backdrop$/.test(el.id)) continue;
      const { customData: _a, name: _b, ...rest } = el as ExcalidrawElement & { name?: string };
      const { customData: _c, name: _d, ...was } = source as ExcalidrawElement & { name?: string };
      expect(rest, el.id).toEqual(was);
    }
    // No file is ever part of a patch, and applying it keeps every id.
    expect(patched(scene.elements, elements).map((e) => e.id)).toEqual(
      scene.elements.map((e) => e.id),
    );
  });

  it("with no translation at all, changes only the board's own words and names every item untranslated", async () => {
    const { board, laidOut, scene, options } = await draw(slug);
    const resolved = await resolveTranslation(
      board,
      await translation(board, "ja", () => undefined),
    );
    const input = { laidOut, board, scene, resolved, options };
    const { elements, untranslated } = renderTranslation({ ...input, words: BOARD_WORDS.ja });
    const before = new Map(scene.elements.map((e) => [e.id, e]));
    for (const el of elements) {
      // Nothing is translated: no element carries a state, so none differs for that alone.
      expect(data(el)?.translation, el.id).toBeUndefined();
      // A node's label is drawn as it was: only the board's own words changed.
      if (el.id.startsWith("label/")) {
        expect((el as TextElement).text, el.id).toBe((before.get(el.id) as TextElement).text);
      }
    }
    const nodes = board.nodes.filter((n) => n.kind !== "ref").map((n) => `node:${n.id}`);
    expect(untranslated).toEqual(expect.arrayContaining(nodes));
    // In the source's own words, an empty translation changes nothing at all.
    expect(renderTranslation({ ...input, words: BOARD_WORDS.en }).elements).toEqual([]);
  });
});

describe("renderTranslation", () => {
  it("marks a stale text, and draws its source in its place", async () => {
    const { board } = await draw("checkout-payment");
    const step = board.nodes.find((n) => n.kind === "step") as Board["nodes"][number];
    const file = await translation(board, "ja", (text) => `訳 ${text}`);
    const changed = structuredClone(board);
    (changed.nodes.find((n) => n.id === step.id) as { label: string }).label = `${step.label}!`;
    const changedLaidOut = await layoutBoard(changed);
    const changedScene = renderExcalidraw(changedLaidOut, changed);
    const resolved = await resolveTranslation(changed, file);
    const { elements } = renderTranslation({
      laidOut: changedLaidOut,
      board: changed,
      scene: changedScene,
      resolved,
      words: BOARD_WORDS.ja,
    });
    const shape = elements.find((e) => e.id === `node/${step.id}`) as ExcalidrawElement;
    expect((data(shape)?.translation as Record<string, string> | undefined)?.label).toBe("stale");
    const label = patched(changedScene.elements, elements).find(
      (e) => e.id === `label/${step.id}`,
    ) as TextElement;
    expect(label.text.replaceAll("\n", " ")).toBe(`${step.label}!`);
  });

  it("keeps the boxes an overlay moved where it moved them", async () => {
    const overlay = JSON.parse(readFileSync(path.join(atlas, "overview-web.overlay.json"), "utf8"));
    const { board, laidOut, scene, options } = await draw("overview-web", overlay);
    const resolved = await resolveTranslation(
      board,
      await translation(board, "ja", (text) => `訳 ${text}`),
    );
    const { elements } = renderTranslation({
      laidOut,
      board,
      scene,
      resolved,
      words: BOARD_WORDS.ja,
      options,
    });
    const moved = patched(scene.elements, elements).find((e) => e.id === "node/account");
    const was = scene.elements.find((e) => e.id === "node/account");
    expect([moved?.x, moved?.y]).toEqual([was?.x, was?.y]);
  });

  it("draws Japanese and English translations of one board side by side", async () => {
    const { board, laidOut, scene } = await draw("api--orders");
    const [ja, en] = await Promise.all([
      translation(board, "ja", (text) => `訳 ${text}`),
      translation(board, "en", (_text, key) => (key === "board.title" ? "Orders API" : undefined)),
    ]);
    const [rja, ren] = await Promise.all([
      resolveTranslation(board, ja),
      resolveTranslation(board, en),
    ]);
    const pja = renderTranslation({ laidOut, board, scene, resolved: rja, words: BOARD_WORDS.ja });
    const pen = renderTranslation({ laidOut, board, scene, resolved: ren, words: BOARD_WORDS.en });
    const title = (patch: ExcalidrawElement[]) =>
      (patch.find((e) => e.id === "title") as TextElement | undefined)?.text;
    expect(title(pja.elements)).toContain("訳");
    expect(title(pen.elements)).toBe("Orders API");
    // English words are the source's, so the English patch keeps every guard line's text.
    const guardText = (elements: ExcalidrawElement[]) =>
      elements.filter((e) => e.id.endsWith("/guard")).map((e) => (e as TextElement).text);
    const sourceGuards = guardText(scene.elements);
    expect(sourceGuards.length).toBeGreaterThan(0);
    expect(guardText(patched(scene.elements, pen.elements))).toEqual(sourceGuards);
    expect(guardText(patched(scene.elements, pja.elements))).not.toEqual(sourceGuards);
  });
});
