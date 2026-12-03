import { readFileSync } from "node:fs";
import path from "node:path";
import { type Board, parseBoard, translatableTexts } from "@groundboard/schema";
import { describe, expect, it } from "vitest";
import { BOARD_WORDS } from "./board-words.ts";
import { layoutBoard } from "./layout.ts";
import { relabelLayout } from "./relabel.ts";
import type { LaidOutBoard } from "./types.ts";

const atlas = path.resolve(import.meta.dirname, "../../../examples/fixtures/.groundboard");
const FIXTURES = [
  "checkout-payment",
  "order-lifecycle",
  "overview-web",
  "web--account",
  "web--checkout",
  "mobile--cart",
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

/** Every text of a board prefixed with a Japanese word, so each one changes. */
function translateAll(board: Board): Board {
  const t = (s: string) => `訳 ${s}`;
  const out = structuredClone(board);
  out.title = t(out.title);
  for (const g of out.groups) g.label = t(g.label);
  for (const n of out.nodes) {
    n.label = t(n.label);
    if (n.detail) n.detail = t(n.detail);
  }
  for (const e of out.edges) if (e.label) e.label = t(e.label);
  for (const f of out.fragments ?? []) {
    if (f.label) f.label = t(f.label);
    for (const o of f.operands) if (o.guard) o.guard = t(o.guard);
  }
  return out;
}

/** Every box, group and arrow of a layout, without its text. */
function geometry(laidOut: LaidOutBoard) {
  return {
    size: [laidOut.width, laidOut.height],
    nodes: laidOut.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]),
    groups: laidOut.groups.map((g) => [g.id, g.x, g.y, g.width, g.height]),
    edges: laidOut.edges.map((e) => [e.id, e.points, e.marker?.tag, e.inRow]),
    tags: laidOut.nodes.flatMap((n) =>
      (n.rowParts?.tags ?? []).map((t) => [t.edgeId, t.x, t.y, t.width, t.height]),
    ),
    fragments: laidOut.sequence?.fragments.map((f) => [f.id, f.x, f.y, f.width, f.height, f.tag]),
    lifelines: laidOut.sequence?.lifelines,
  };
}

describe.each(FIXTURES)("relabelLayout(%s)", (slug) => {
  it("gives back the same layout for its own text in English", async () => {
    const board = load(slug);
    const laidOut = await layoutBoard(board);
    const result = relabelLayout({
      laidOut,
      source: board,
      translated: structuredClone(board),
      words: BOARD_WORDS.en,
    });
    expect(result.laidOut).toEqual(laidOut);
    expect(result.overflow).toEqual([]);
  });

  it("changes text only, never a box, a group or an arrow", async () => {
    const board = load(slug);
    const laidOut = await layoutBoard(board);
    const translated = translateAll(board);
    const result = relabelLayout({ laidOut, source: board, translated, words: BOARD_WORDS.ja });
    expect(geometry(result.laidOut)).toEqual(geometry(laidOut));
    // Something did change, but on a board of tables only: their names are frame names, which
    // the renderer draws from the board, and a column's row holds no text to translate.
    if (slug !== "overview-db") expect(result.laidOut).not.toEqual(laidOut);
  });
});

describe("relabelLayout in Japanese", () => {
  it("writes the guard line, row tags and the async suffix in Japanese", async () => {
    const orders = load("api--orders");
    const laidOut = await layoutBoard(orders);
    const { laidOut: ja } = relabelLayout({
      laidOut,
      source: orders,
      translated: orders,
      words: BOARD_WORDS.ja,
    });
    const guards = ja.nodes.flatMap((n) => (n.rowParts?.guard ? [n.rowParts.guard.text] : []));
    expect(guards.length).toBeGreaterThan(0);
    for (const text of guards) expect(text).toMatch(/^(?:ガード: |ガード未検出)/);
    const tags = ja.nodes.flatMap((n) => n.rowParts?.tags ?? []);
    for (const tag of tags) expect(tag.text).toMatch(/^(?:読取|書込|投入) /);

    const handler = load("place-order-handler");
    const seq = relabelLayout({
      laidOut: await layoutBoard(handler),
      source: handler,
      translated: handler,
      words: BOARD_WORDS.ja,
    }).laidOut;
    const async = handler.edges.filter((e) => e.messageType === "async").map((e) => e.id);
    expect(async.length).toBeGreaterThan(0);
    for (const edge of seq.edges.filter((e) => async.includes(e.id))) {
      expect(edge.label?.text.replaceAll("\n", "")).toContain("(非同期)");
    }
    const captions = seq.nodes.flatMap((n) => (n.caption ? [n.caption.text] : []));
    expect(captions).toContain("システム");
  });

  it("names each overflowing text by its translation key, and a fixed word by none", async () => {
    for (const slug of ["api--orders", "place-order-handler", "web--checkout"]) {
      const board = load(slug);
      const long = structuredClone(board);
      const t = (text: string) => `${text} とても長い翻訳の文章が続きます`.repeat(4);
      for (const n of long.nodes) n.label = t(n.label);
      for (const e of long.edges) if (e.label) e.label = t(e.label);
      for (const f of long.fragments ?? [])
        for (const o of f.operands) if (o.guard) o.guard = t(o.guard);
      const { overflow } = relabelLayout({
        laidOut: await layoutBoard(board),
        source: board,
        translated: long,
        words: BOARD_WORDS.ja,
      });
      const keys = new Set(translatableTexts(board).map((text) => text.key));
      expect(
        overflow.some((o) => o.key !== undefined),
        slug,
      ).toBe(true);
      for (const o of overflow) {
        if (["tag", "caption", "category"].includes(o.part)) expect(o.key, slug).toBeUndefined();
        else if (o.key !== undefined) expect(keys.has(o.key), `${slug} ${o.key}`).toBe(true);
      }
    }
  });

  it("does not count a Japanese participant caption that fits its box against the label", async () => {
    const handler = load("place-order-handler");
    const translated = structuredClone(handler);
    for (const node of translated.nodes) if (node.kind === "participant") node.label = "DB";
    const { laidOut, overflow } = relabelLayout({
      laidOut: await layoutBoard(handler),
      source: handler,
      translated,
      words: BOARD_WORDS.ja,
    });
    const before = await layoutBoard(handler);
    for (const node of laidOut.nodes) {
      const was = before.nodes.find((n) => n.id === node.id);
      // A label of the same height leaves its caption exactly where the layout put it.
      if (node.caption && was?.caption && node.textHeight === was.textHeight) {
        expect(node.caption.y, node.id).toBe(was.caption.y);
      }
    }
    const db = laidOut.nodes.find((n) => n.caption?.text === "データベース");
    expect(db?.caption?.width).toBeGreaterThan(0);
    expect(overflow).toEqual([]);
  });

  it("lists a long translation that does not fit its wireframe box", async () => {
    const board = load("web--checkout");
    const laidOut = await layoutBoard(board);
    const target = board.nodes.find(
      (n) => n.kind === "element" && n.role === "button",
    ) as Board["nodes"][number];
    const translated = structuredClone(board);
    const node = translated.nodes.find((n) => n.id === target.id) as Board["nodes"][number];
    node.label = "この注文の内容と金額を確認してからお支払いを確定してください".repeat(3);
    const result = relabelLayout({ laidOut, source: board, translated, words: BOARD_WORDS.en });
    const spilled = result.overflow.find((o) => o.id === target.id);
    expect(spilled?.part).toBe("label");
    expect(spilled?.needed.height).toBeGreaterThan(spilled?.room.height ?? Infinity);
    const before = laidOut.nodes.find((n) => n.id === target.id);
    const after = result.laidOut.nodes.find((n) => n.id === target.id);
    expect([after?.x, after?.y, after?.width, after?.height]).toEqual([
      before?.x,
      before?.y,
      before?.width,
      before?.height,
    ]);
  });
});
