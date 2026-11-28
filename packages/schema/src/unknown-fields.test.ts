import { describe, expect, test } from "vitest";
import { lintUnknownFields } from "./unknown-fields.ts";
import { parseBoard } from "./validate.ts";

// biome-ignore lint/suspicious/noExplicitAny: test boards are mutated freely
function base(): Record<string, any> {
  return {
    schemaVersion: 1,
    title: "t",
    question: "q?",
    nodes: [
      { id: "n1", kind: "step", label: "one", sourceIds: ["s1"] },
      { id: "n2", kind: "note", label: "two" },
    ],
    edges: [{ id: "e1", from: "n1", to: "n2", kind: "flow", detail: "why" }],
    sources: [{ id: "s1", path: "src/a.ts", line: 1, quote: "x" }],
  };
}

describe("lintUnknownFields", () => {
  test("says nothing about a board that uses only its fields, or points at its JSON Schema", () => {
    expect(lintUnknownFields(base())).toEqual([]);
    expect(lintUnknownFields({ ...base(), $schema: "../board.schema.json" })).toEqual([]);
  });

  test("names an unknown field of an edge, a node and the board, and the board stays valid", () => {
    const b = base();
    b.edges[0].foo = 1;
    b.nodes[1].bar = "x";
    b.baz = true;
    expect(lintUnknownFields(b)).toEqual([
      "baz is not a board field and was dropped; see get_board_schema",
      "nodes[1].bar is not a board field and was dropped; see get_board_schema",
      "edges[0].foo is not a board field and was dropped; see get_board_schema",
    ]);
    expect(parseBoard(b).ok).toBe(true);
  });

  test("counts one field repeated on many edges in a single warning", () => {
    const b = base();
    b.edges = Array.from({ length: 12 }, (_, i) => ({
      id: `e${i}`,
      from: "n1",
      to: "n2",
      note: "x",
    }));
    const warnings = lintUnknownFields(b);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toBe(
      "`note` on 12 edges[] (edges[0].note, edges[1].note, edges[2].note, and 9 more) is not a board field and was dropped; see get_board_schema",
    );
  });

  test("reads nested objects and each kind of source", () => {
    const b = base();
    b.repo = { url: "https://example.com/r", branch: "main" };
    b.nodes.push({
      id: "ep",
      kind: "endpoint",
      label: "GET /x",
      guards: [{ name: "auth", role: "admin" }],
      handler: { shape: "flow", why: "branches" },
    });
    b.sources.push({ id: "f", kind: "figma", fileKey: "abcdefghij", nodeId: "1:2", path: "x" });
    b.sources.push({ id: "c", path: "a.ts", line: 1, url: "x" });
    b.fragments = [{ id: "f1", kind: "opt", operands: [{ id: "o", label: "x" }], note: "y" }];
    expect(lintUnknownFields(b)).toEqual([
      "repo.branch is not a board field and was dropped; see get_board_schema",
      "nodes[2].guards[0].role is not a board field and was dropped; see get_board_schema",
      "nodes[2].handler.why is not a board field and was dropped; see get_board_schema",
      "fragments[0].note is not a board field and was dropped; see get_board_schema",
      "fragments[0].operands[0].label is not a board field and was dropped; see get_board_schema",
      "sources[1].path is not a board field and was dropped; see get_board_schema",
      "sources[2].url is not a board field and was dropped; see get_board_schema",
    ]);
  });

  test("leaves values that are not objects to the schema", () => {
    expect(lintUnknownFields(null)).toEqual([]);
    expect(lintUnknownFields({ nodes: "x", edges: [1, null] })).toEqual([]);
  });
});
