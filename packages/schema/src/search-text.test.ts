import { describe, expect, it } from "vitest";
import { sequenceBoard } from "../test/sequence-board.ts";
import type { Board } from "./board.ts";
import { boardSearchEntries, cutSearchText, SEARCH_LIMITS } from "./search-text.ts";
import { resolveTranslation, sourceHash, type Translation } from "./translation.ts";
import { parseBoard } from "./validate.ts";

/** A board with the defaults parsing fills in; the search text does not need it to validate. */
const board = (extra: Partial<Board>): Board =>
  ({
    schemaVersion: 1,
    title: "Board",
    question: "What does it hold?",
    groups: [],
    nodes: [],
    edges: [],
    sources: [],
    ...extra,
  }) as Board;

const byNode = (entries: Array<{ nodeId?: string; text: string }>, nodeId?: string) =>
  entries.find((e) => e.nodeId === nodeId)?.text.split("\n") ?? [];

describe("boardSearchEntries", () => {
  it("finds a table's column names, types and notes under the table", () => {
    const { entries } = boardSearchEntries(
      board({
        nodes: [
          {
            id: "orders",
            kind: "table",
            label: "orders",
            sourceIds: [],
            ref: "db:orders",
            columns: [
              { name: "id", type: "uuid", pk: true },
              { name: "cancel_reason", type: "text", note: "Why the customer cancelled" },
            ],
          },
        ] as Board["nodes"],
      }),
    );
    expect(byNode(entries, "orders")).toEqual([
      "orders",
      "db:orders",
      "id uuid",
      "cancel_reason text",
      "Why the customer cancelled",
    ]);
  });

  it("finds an endpoint's method and path and its guards under the endpoint", () => {
    const { entries } = boardSearchEntries(
      board({
        nodes: [
          {
            id: "orders",
            kind: "resource",
            label: "Orders",
            pathPrefix: "/v1",
            sourceIds: [],
          },
          {
            id: "get",
            kind: "endpoint",
            label: "Read one order",
            method: "GET",
            path: "/orders/{id}",
            parentId: "orders",
            guards: [{ name: "requireAuth", sourceIds: [] }],
            sourceIds: [],
          },
        ] as Board["nodes"],
      }),
    );
    expect(byNode(entries, "orders")).toContain("/v1");
    expect(byNode(entries, "get")).toEqual(["Read one order", "GET /orders/{id}", "requireAuth"]);
  });

  it("finds a job's trigger under the job", () => {
    const { entries } = boardSearchEntries(
      board({
        nodes: [
          {
            id: "nightly",
            kind: "job",
            label: "Nightly report",
            trigger: { type: "cron", schedule: "0 3 * * *" },
            sourceIds: [],
          },
          {
            id: "receipt",
            kind: "job",
            label: "Send receipt",
            trigger: { type: "queue", queue: "receipts" },
            sourceIds: [],
          },
        ] as Board["nodes"],
      }),
    );
    expect(byNode(entries, "nightly")).toContain("0 3 * * *");
    expect(byNode(entries, "receipt")).toContain("receipts");
  });

  it("puts a message under its own id, any other edge under its from, a fragment under its first message", () => {
    const parsed = parseBoard(sequenceBoard());
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const { entries } = boardSearchEntries(parsed.value);
    expect(byNode(entries, "m2")).toEqual(["authorize(amount)"]);
    expect(byNode(entries, "m1")).toEqual(["POST /api/orders", "api:orders/post"]);
    // The operand `ok` starts at m4; its loop `each` starts at m5; `declined` at m7.
    expect(byNode(entries, "m4")).toContain("authorized");
    expect(byNode(entries, "m5")).toContain("each cart line");
    expect(byNode(entries, "m7")).toContain("declined");

    const flow = boardSearchEntries(
      board({
        nodes: [
          { id: "a", kind: "step", label: "Start", sourceIds: [] },
          { id: "b", kind: "step", label: "End", sourceIds: [] },
        ] as Board["nodes"],
        edges: [{ id: "a-b", from: "a", to: "b", kind: "flow", label: "on retry", sourceIds: [] }],
      }),
    );
    expect(byNode(flow.entries, "a")).toEqual(["Start", "on retry"]);
  });

  it("puts a fragment with no message under the board", () => {
    const { entries } = boardSearchEntries(
      board({
        question: "Q",
        nodes: [{ id: "p", kind: "participant", label: "P", sourceIds: [] }] as Board["nodes"],
        fragments: [
          {
            id: "f",
            kind: "opt",
            label: "maybe",
            operands: [{ id: "o", guard: "when idle", sourceIds: [] }],
          },
        ],
      }),
    );
    expect(byNode(entries, undefined)).toEqual(["Q", "maybe", "when idle"]);
  });

  it("leads the question and group labels to the board, and leaves the title out", () => {
    const { entries } = boardSearchEntries(
      board({
        title: "Sign-in board",
        question: "What happens on the first sign in?",
        groups: [{ id: "g", label: "Login area" }],
        nodes: [{ id: "n", kind: "step", label: "Sign in", sourceIds: [] }] as Board["nodes"],
      }),
    );
    expect(entries[0]).toEqual({ text: "What happens on the first sign in?\nLogin area" });
    expect(entries.some((e) => e.text.includes("Sign-in board"))).toBe(false);
  });

  it("drops duplicate and empty texts of one place", () => {
    const { entries } = boardSearchEntries(
      board({
        nodes: [
          { id: "n", kind: "step", label: "Pay", detail: "Pay", action: "  ", sourceIds: [] },
        ] as Board["nodes"],
      }),
    );
    expect(byNode(entries, "n")).toEqual(["Pay"]);
  });

  it("adds the current translations by language, never a stale or missing one", async () => {
    const b = board({
      lang: "en",
      nodes: [
        { id: "cancel", kind: "step", label: "Cancel order", detail: "Refunds", sourceIds: [] },
        { id: "pay", kind: "step", label: "Pay", sourceIds: [] },
      ] as Board["nodes"],
    });
    const translation: Translation = {
      schemaVersion: 1,
      lang: "vi",
      nodes: {
        cancel: {
          label: { text: "Huỷ đơn", from: await sourceHash("Cancel order") },
          detail: { text: "Hoàn tiền (cũ)", from: await sourceHash("Refunded") },
        },
      },
    };
    const resolved = await resolveTranslation(b, translation);
    const { entries } = boardSearchEntries(b, [{ lang: "vi", resolved }]);
    const cancel = entries.find((e) => e.nodeId === "cancel");
    expect(cancel?.texts).toEqual({ vi: "Huỷ đơn" });
    expect(entries.find((e) => e.nodeId === "pay")?.texts).toBeUndefined();
  });

  it("cuts a long text and stops at the board's budget", () => {
    const long = "x".repeat(400);
    const one = boardSearchEntries(
      board({
        nodes: [{ id: "n", kind: "step", label: long, sourceIds: [] }] as Board["nodes"],
      }),
    );
    expect(byNode(one.entries, "n")[0]).toHaveLength(SEARCH_LIMITS.pieceChars);
    expect(one.truncated).toBe(false);

    const nodes = Array.from({ length: 20 }, (_, i) => ({
      id: `n${i}`,
      kind: "step",
      label: `${i}`.padEnd(100, "y"),
      sourceIds: [],
    })) as Board["nodes"];
    const cut = boardSearchEntries(board({ question: "Q", nodes }), [], {
      pieceChars: 300,
      boardChars: 1000,
    });
    expect(cut.truncated).toBe(true);
    const total = cut.entries.reduce((sum, e) => sum + e.text.length, 0);
    expect(total).toBeLessThanOrEqual(1000);
    expect(cut.entries.length).toBeLessThan(21);
  });

  it("gives the same entries twice", () => {
    const parsed = parseBoard(sequenceBoard());
    if (!parsed.ok) throw new Error("invalid");
    expect(boardSearchEntries(parsed.value)).toEqual(boardSearchEntries(parsed.value));
  });
});

describe("cutSearchText", () => {
  it("never leaves half of a surrogate pair", () => {
    expect(cutSearchText("ab😀", 3)).toBe("ab");
    expect(cutSearchText("abc", 3)).toBe("abc");
  });
});
