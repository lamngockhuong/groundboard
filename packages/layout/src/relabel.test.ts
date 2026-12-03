import { readFileSync } from "node:fs";
import path from "node:path";
import { type Board, parseBoard, translatableTexts } from "@groundboard/schema";
import { describe, expect, it } from "vitest";
import { sequenceBoard } from "../../schema/test/sequence-board.ts";
import { BOARD_WORDS } from "./board-words.ts";
import { layoutBoard } from "./layout.ts";
import { measureText } from "./measure.ts";
import { relabelLayout, type TextOverflow } from "./relabel.ts";
import { SMALL_FONT_SIZE } from "./text.ts";
import type { LaidOutBoard, LaidOutText } from "./types.ts";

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

/** The test sequence board, changed by `edit` before it is parsed. */
function sequence(edit: (raw: ReturnType<typeof sequenceBoard>) => void = () => {}): Board {
  const raw = sequenceBoard();
  edit(raw);
  const parsed = parseBoard(raw);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
  return parsed.value;
}

/** Relabels `board` laid out, with the translation `edit` makes of it, in Japanese. */
async function relabelSequence(board: Board, edit: (translated: Board) => void) {
  const laidOut = await layoutBoard(board);
  const translated = structuredClone(board);
  edit(translated);
  return relabelLayout({ laidOut, source: board, translated, words: BOARD_WORDS.ja });
}

const lineWidths = (text: string) =>
  text.split("\n").map((line) => measureText(line, SMALL_FONT_SIZE).width);
const messageLabel = (laidOut: LaidOutBoard, id: string) =>
  laidOut.edges.find((e) => e.id === id)?.label as LaidOutText;
const fragmentOf = (laidOut: LaidOutBoard, id: string) =>
  laidOut.sequence?.fragments.find((f) => f.id === id) as NonNullable<
    LaidOutBoard["sequence"]
  >["fragments"][number];
const guardOf = (laidOut: LaidOutBoard, fragmentId: string, operandId: string) =>
  fragmentOf(laidOut, fragmentId).operands.find((o) => o.id === operandId)?.guard as LaidOutText;
/** The space between the two lifelines a message joins, less the label's padding each side. */
const spanOf = (laidOut: LaidOutBoard, id: string) => {
  const [a, b] = laidOut.edges.find((e) => e.id === id)?.points ?? [];
  return Math.abs((b?.[0] ?? 0) - (a?.[0] ?? 0)) - 24;
};

describe("relabelLayout on a sequence board", () => {
  it("wraps a message to the space between its lifelines, not to the width of a source label", async () => {
    // Two long words: the source wraps in two lines, and the columns are only as far apart as
    // the wider one needs.
    const board = sequence((raw) => {
      (raw.edges[0] as { label: string }).label = "authorize_the_total_now payment_gateway_call";
    });
    const { laidOut: before } = await relabelSequence(board, () => {});
    const span = spanOf(before, "m1");
    expect(span).toBeLessThan(260);
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      (t.edges[0] as { label: string }).label = "注".repeat(20);
    });
    const label = messageLabel(laidOut, "m1");
    expect(label.height).toBe(messageLabel(before, "m1").height);
    for (const width of lineWidths(label.text)) expect(width).toBeLessThanOrEqual(span);
    expect(overflow).toEqual([]);
  });

  it("keeps a translation on one line when the space between its lifelines is wider than 260", async () => {
    const board = sequence();
    const { laidOut: before } = await relabelSequence(board, () => {});
    // From the API to the database, across the payment gateway's column.
    const span = spanOf(before, "m4");
    const text = "注".repeat(22);
    expect(measureText(`4. ${text}`, SMALL_FONT_SIZE).width).toBeGreaterThan(260);
    expect(measureText(`4. ${text}`, SMALL_FONT_SIZE).width).toBeLessThanOrEqual(span);
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      (t.edges.find((e) => e.id === "m4") as { label: string }).label = text;
    });
    expect(messageLabel(laidOut, "m4").text).not.toContain("\n");
    expect(overflow).toEqual([]);
  });

  it("lists a message that needs more lines than its source in the space it has", async () => {
    const board = sequence();
    const { laidOut: before } = await relabelSequence(board, () => {});
    const { overflow } = await relabelSequence(board, (t) => {
      (t.edges.find((e) => e.id === "m4") as { label: string }).label = "注".repeat(200);
    });
    const spilled = overflow.find((o) => o.id === "m4") as TextOverflow;
    expect(spilled.key).toBe("edges.m4.label");
    expect(spilled.room.width).toBe(spanOf(before, "m4"));
    expect(spilled.needed.width).toBeLessThanOrEqual(spilled.room.width);
    expect(spilled.needed.height).toBeGreaterThan(spilled.room.height);
  });

  it("gives a guard the room of its frame, not of its source guard", async () => {
    const board = sequence();
    const { laidOut: before } = await relabelSequence(board, () => {});
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      const pay = t.fragments?.find((f) => f.id === "pay");
      (pay?.operands[0] as { guard: string }).guard = "注".repeat(30);
      (pay?.operands[1] as { guard: string }).guard = "注".repeat(30);
    });
    const frame = fragmentOf(laidOut, "pay");
    for (const id of ["ok", "declined"]) {
      const guard = guardOf(laidOut, "pay", id);
      expect(guard.width).toBeGreaterThan(guardOf(before, "pay", id).width);
      expect(guard.text).not.toContain("\n");
      expect(guard.x + guard.width).toBeLessThanOrEqual(frame.x + frame.width);
    }
    expect(overflow).toEqual([]);
  });

  it("lists a guard wider than its frame, with the room up to the frame's edge", async () => {
    const board = sequence();
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      const lines = t.fragments?.find((f) => f.id === "lines");
      (lines?.operands[0] as { guard: string }).guard = "注".repeat(60);
    });
    const frame = fragmentOf(laidOut, "lines");
    const guard = guardOf(laidOut, "lines", "each");
    const spilled = overflow.find((o) => o.id === "each") as TextOverflow;
    expect(spilled.key).toBe("operands.each.guard");
    expect(spilled.room.width).toBe(frame.x + frame.width - 6 - guard.x);
    expect(spilled.needed.height).toBeGreaterThan(spilled.room.height);
    for (const width of lineWidths(guard.text))
      expect(width).toBeLessThanOrEqual(spilled.room.width);
  });

  it("moves the first guard after a fragment label that grew, so the two never overlap", async () => {
    const board = sequence((raw) => {
      (raw.fragments[0] as { label?: string }).label = "payment";
    });
    const { laidOut: before } = await relabelSequence(board, () => {});
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      const pay = t.fragments?.find((f) => f.id === "pay") as NonNullable<Board["fragments"]>[0];
      pay.label = "注".repeat(12);
    });
    const frame = fragmentOf(laidOut, "pay");
    const label = frame.label as LaidOutText;
    const guard = guardOf(laidOut, "pay", "ok");
    expect(label.width).toBeGreaterThan((fragmentOf(before, "pay").label as LaidOutText).width);
    expect(guard.x).toBeGreaterThanOrEqual(label.x + label.width);
    expect(guard.x + guard.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(guard.text).toBe(guardOf(before, "pay", "ok").text);
    // The divider's guard does not share the header row: it stays where it was.
    expect(guardOf(laidOut, "pay", "declined")).toEqual(guardOf(before, "pay", "declined"));
    expect(overflow).toEqual([]);
  });

  /** The test board with a message from the API to itself, `m8`, alone in an `opt`. */
  const withSelfLoop = (note: boolean) =>
    sequence((raw) => {
      raw.fragments.push({
        id: "chk",
        kind: "opt",
        operands: [{ id: "cached", guard: "cached", sourceIds: ["if-ok"] }],
      });
      raw.edges.push({
        id: "m8",
        kind: "message",
        from: "api",
        to: "api",
        label: "check",
        operandId: "cached",
        sourceIds: ["auth"],
      });
      if (note)
        raw.nodes.push({ id: "why", kind: "note", label: "Cached for a minute", about: "m8" });
    });

  it("keeps the label of a message to itself inside the frame around it", async () => {
    const board = withSelfLoop(false);
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      (t.edges.find((e) => e.id === "m8") as { label: string }).label = "注".repeat(8);
    });
    const frame = fragmentOf(laidOut, "chk");
    const label = messageLabel(laidOut, "m8");
    const right = frame.x + frame.width - 14;
    for (const width of lineWidths(label.text)) expect(label.x + width).toBeLessThanOrEqual(right);
    // It needs more lines than the source had: listed, with the room up to the frame.
    const spilled = overflow.find((o) => o.id === "m8") as TextOverflow;
    expect(spilled.room.width).toBeCloseTo(right - label.x, 1);
    expect(spilled.needed.height).toBeGreaterThan(spilled.room.height);
  });

  it("keeps the label of a message to itself short of the line to a note about it", async () => {
    const board = withSelfLoop(true);
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      (t.edges.find((e) => e.id === "m8") as { label: string }).label = "注".repeat(8);
    });
    const start = laidOut.sequence?.anchors?.find((a) => a.edgeId === "m8")?.points[0] as [
      number,
      number,
    ];
    const label = messageLabel(laidOut, "m8");
    for (const width of lineWidths(label.text)) expect(label.x + width).toBeLessThan(start[0]);
    expect(overflow.map((o) => o.id)).toContain("m8");
  });

  it("keeps every message label inside its frames and short of the lines to notes", async () => {
    const board = withSelfLoop(true);
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      for (const e of t.edges) e.label = `${e.label} ${"注".repeat(12)}`;
    });
    const listed = new Set(overflow.map((o) => o.id));
    const operandOf = new Map(board.edges.map((e) => [e.id, e.operandId]));
    const frameOf = (operandId: string | undefined) =>
      board.fragments?.find((f) => f.operands.some((o) => o.id === operandId))?.id;
    for (const edge of laidOut.edges) {
      if (!edge.label || listed.has(edge.id)) continue;
      const frameId = frameOf(operandOf.get(edge.id));
      if (frameId !== undefined) {
        const frame = fragmentOf(laidOut, frameId);
        expect(edge.label.x, edge.id).toBeGreaterThanOrEqual(frame.x);
        expect(edge.label.x + edge.label.width, edge.id).toBeLessThanOrEqual(frame.x + frame.width);
      }
      const anchor = laidOut.sequence?.anchors?.find((a) => a.edgeId === edge.id);
      if (anchor) {
        expect(edge.label.x + edge.label.width, edge.id).toBeLessThan(anchor.points[0]?.[0] ?? 0);
      }
    }
  });

  it("leaves the first guard its room when a translated fragment label is long", async () => {
    const board = sequence((raw) => {
      (raw.fragments[0] as { label?: string }).label = "payment";
    });
    const { laidOut: before } = await relabelSequence(board, () => {});
    const { laidOut, overflow } = await relabelSequence(board, (t) => {
      const pay = t.fragments?.find((f) => f.id === "pay") as NonNullable<Board["fragments"]>[0];
      pay.label = "注".repeat(80);
    });
    const frame = fragmentOf(laidOut, "pay");
    const label = frame.label as LaidOutText;
    const guard = guardOf(laidOut, "pay", "ok");
    // The guard keeps its source lines, after the label, inside the frame.
    expect(guard.text).toBe(guardOf(before, "pay", "ok").text);
    expect(guard.x).toBeGreaterThanOrEqual(label.x + label.width);
    expect(guard.x + guard.width).toBeLessThanOrEqual(frame.x + frame.width);
    // The label takes more lines than the header holds: listed.
    expect(overflow.map((o) => o.key)).toEqual(["fragments.pay.label"]);
  });

  it("draws no two texts of a translated sequence board over each other unless one is listed", async () => {
    const board = load("place-order-handler");
    const laidOut = await layoutBoard(board);
    const result = relabelLayout({
      laidOut,
      source: board,
      translated: translateAll(board),
      words: BOARD_WORDS.ja,
    });
    const listed = new Set(result.overflow.map((o) => o.id));
    const boxes: Array<{ id: string; box: LaidOutText | LaidOutBoard["nodes"][number] }> = [];
    for (const node of result.laidOut.nodes) boxes.push({ id: node.id, box: node });
    for (const edge of result.laidOut.edges)
      if (edge.label) boxes.push({ id: edge.id, box: edge.label });
    for (const fragment of result.laidOut.sequence?.fragments ?? []) {
      boxes.push({ id: fragment.id, box: fragment.tag });
      if (fragment.label) boxes.push({ id: fragment.id, box: fragment.label });
      for (const operand of fragment.operands) {
        if (operand.guard) boxes.push({ id: operand.id, box: operand.guard });
      }
    }
    const overlap = (a: (typeof boxes)[number]["box"], b: (typeof boxes)[number]["box"]) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    const hits: string[] = [];
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        if (overlap(a.box, b.box) && !listed.has(a.id) && !listed.has(b.id)) {
          hits.push(`${a.id} × ${b.id}`);
        }
      }
    });
    expect(hits).toEqual([]);
  });
});

describe("relabelLayout on a screen board's ref markers", () => {
  /** `slug`, changed by `edit` before it is laid out, and its marker lines by edge id. */
  async function markers(slug: string, edit: (board: Board) => void = () => {}) {
    const board = structuredClone(load(slug));
    edit(board);
    const laidOut = await layoutBoard(board);
    return { board, laidOut };
  }
  const lineOf = (laidOut: LaidOutBoard, id: string) =>
    laidOut.edges.find((e) => e.id === id)?.marker?.line as LaidOutText;
  const listWidth = (laidOut: LaidOutBoard, screenId: string) =>
    Math.max(
      ...laidOut.edges.flatMap((e) =>
        e.marker?.screenId === screenId ? [e.marker.line.width] : [],
      ),
    );
  const label = (board: Board, id: string, text: string) => {
    (board.edges.find((e) => e.id === id) as Board["edges"][number]).label = text;
  };
  function relabel(source: Board, laidOut: LaidOutBoard, edit: (translated: Board) => void) {
    const translated = structuredClone(source);
    edit(translated);
    return relabelLayout({ laidOut, source, translated, words: BOARD_WORDS.ja });
  }

  it("gives a line the width of its frame's whole list, not of its own source line", async () => {
    const { board, laidOut } = await markers("web--checkout", (b) => label(b, "back-cart", "back"));
    const room = listWidth(laidOut, "checkout");
    const text = "注".repeat(6);
    const { laidOut: ja, overflow } = relabel(board, laidOut, (t) => label(t, "back-cart", text));
    const line = lineOf(ja, "back-cart");
    expect(line.text).toBe(`3 ${text} → web:cart`);
    expect(line.width).toBeGreaterThan(lineOf(laidOut, "back-cart").width);
    expect(line.width).toBeLessThanOrEqual(room);
    expect(overflow).toEqual([]);
  });

  it("wraps the label again so the ref fits the last line inside the list", async () => {
    const { board, laidOut } = await markers("web--checkout", (b) =>
      label(b, "pay-home", "after paying for the whole order"),
    );
    const source = lineOf(laidOut, "pay-home");
    expect(source.text.split("\n")).toHaveLength(2);
    const room = listWidth(laidOut, "checkout");
    const text = "注".repeat(10);
    // Wrapped as an arrow label, the translation is one line, and the line with its ref is
    // wider than the list.
    expect(measureText(`1 ${text} → web:home`, SMALL_FONT_SIZE).width).toBeGreaterThan(room);
    const { laidOut: ja, overflow } = relabel(board, laidOut, (t) => label(t, "pay-home", text));
    const line = lineOf(ja, "pay-home");
    const lines = line.text.split("\n");
    // Only the end of the label moves down with the ref.
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^1 注+$/);
    expect(lines[1]).toMatch(/^注+ → web:home$/);
    expect(line.text.replace(/[^注]/g, "")).toBe(text);
    for (const width of lineWidths(line.text)) expect(width).toBeLessThanOrEqual(room);
    expect(overflow).toEqual([]);
  });

  it("keeps a translation on one line when the list is wide enough for it", async () => {
    const { board, laidOut } = await markers("web--checkout", (b) => {
      label(b, "back-cart", "back");
      (b.edges.find((e) => e.id === "pay-orders") as { toRef: string }).toRef =
        "api:orders/post-an-order-with-its-lines";
    });
    const text = "注".repeat(11);
    // An arrow label wraps at 160 px: this one would take two lines where its source took one.
    expect(measureText(text, SMALL_FONT_SIZE).width).toBeGreaterThan(160);
    const { laidOut: ja, overflow } = relabel(board, laidOut, (t) => label(t, "back-cart", text));
    expect(lineOf(ja, "back-cart").text).toBe(`3 ${text} → web:cart`);
    expect(overflow).toEqual([]);
  });

  it("lists a line that needs more lines than its source", async () => {
    const { board, laidOut } = await markers("web--checkout");
    const { overflow } = relabel(board, laidOut, (t) => label(t, "pay-home", "注".repeat(60)));
    const spilled = overflow.find((o) => o.id === "pay-home") as TextOverflow;
    expect(spilled.part).toBe("line");
    expect(spilled.key).toBe("edges.pay-home.label");
    expect(spilled.room.width).toBe(listWidth(laidOut, "checkout"));
    expect(spilled.needed.height).toBeGreaterThan(spilled.room.height);
  });

  it("leaves the line of a marker without a label as it was", async () => {
    const { board, laidOut } = await markers("web--checkout");
    const { laidOut: ja } = relabel(board, laidOut, (t) => label(t, "pay-home", "注".repeat(4)));
    for (const id of ["back-cart", "pay-orders"]) {
      expect(ja.edges.find((e) => e.id === id)).toBe(laidOut.edges.find((e) => e.id === id));
    }
  });

  it("measures each line against the list of its own frame", async () => {
    const { board, laidOut } = await markers("mobile--order-detail", (b) => {
      label(b, "again-get", "retry");
      label(b, "back-catalog", "back");
    });
    expect(listWidth(laidOut, "failed")).toBeGreaterThan(listWidth(laidOut, "loaded"));
    const { overflow } = relabel(board, laidOut, (t) => label(t, "back-catalog", "注".repeat(30)));
    const spilled = overflow.find((o) => o.id === "back-catalog") as TextOverflow;
    expect(spilled.room.width).toBe(listWidth(laidOut, "loaded"));
  });
});

describe("relabelLayout and the rounding of measured widths", () => {
  /** mobile--cart laid out, its `line-total` text box made `width` wide, with a new label. */
  async function lineTotal(width: number, text: string) {
    const board = load("mobile--cart");
    const laidOut = await layoutBoard(board);
    const node = laidOut.nodes.find((n) => n.id === "line-total") as LaidOutBoard["nodes"][number];
    expect(node.role).toBe("text");
    node.width = width;
    const translated = structuredClone(board);
    (translated.nodes.find((n) => n.id === "line-total") as Board["nodes"][number]).label = text;
    return relabelLayout({ laidOut, source: board, translated, words: BOARD_WORDS.ja });
  }

  it("does not list a text wrapped to a room of 67.2 px that measures 68", async () => {
    // A bare text keeps 4 px each side: a box of 75.2 px leaves 67.2 for its text.
    const { laidOut, overflow } = await lineTotal(75.2, "注注注注");
    const node = laidOut.nodes.find((n) => n.id === "line-total");
    expect(node?.text).toBe("注注注注");
    expect(node?.textWidth).toBe(68);
    expect(overflow).toEqual([]);
  });

  it("lists a text that does not fit its room once rounded", async () => {
    // One character is 16.8 px wide and cannot be broken: it does not fit 15.2 px.
    const { overflow } = await lineTotal(23.2, "注");
    const spilled = overflow.find((o) => o.id === "line-total") as TextOverflow;
    expect(spilled.needed.width).toBe(17);
    expect(spilled.room.width).toBe(15.2);
  });
});
