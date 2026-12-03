import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildTranslation,
  LIMITS,
  parseBoard,
  sourceHash,
  translatableTexts,
} from "@groundboard/schema";
import { describe, expect, test } from "vitest";
import { renderBoard, SOURCES_NOT_CHECKED, validateBoard } from "./pipeline.ts";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const load = (name: string) =>
  JSON.parse(readFileSync(path.join(repoRoot, "examples", `${name}.board.json`), "utf8"));

/**
 * The two examples cite their design notes (`decisions.md`, `README.md`) as code sources, from
 * before doc sources existed; the examples are kept unchanged, so they carry this warning.
 */
const DOC_AS_CODE = /cites a document as code/;
const otherWarnings = (warnings: string[]) => warnings.filter((w) => !DOC_AS_CODE.test(w));

const statusOf = (scene: { elements: Array<{ id: string; text?: string }> } | undefined) =>
  scene?.elements.find((e) => e.id === "title-status")?.text;

describe("renderBoard", () => {
  test.each(["checkout-flow", "order-state-machine"])(
    "renders %s with checked sources",
    async (name) => {
      const result = await renderBoard(load(name), { checkSourcesRoot: repoRoot });
      expect(result.issues).toEqual([]);
      expect(result.ok).toBe(true);
      expect(otherWarnings(result.warnings)).toEqual([]);
      expect(result.warnings.some((w) => DOC_AS_CODE.test(w))).toBe(true);
      expect(result.sourcesChecked).toEqual({ root: "working tree" });
      expect(statusOf(result.scene)).toBe("Sources checked against the working tree");
    },
  );

  test("warns and says so on the board when sources are not checked", async () => {
    const result = await renderBoard(load("checkout-flow"));
    expect(result.ok).toBe(true);
    expect(otherWarnings(result.warnings)).toEqual([SOURCES_NOT_CHECKED]);
    expect(statusOf(result.scene)).toBe("Sources NOT checked");
  });

  test("returns issues and no scene for an invalid board", async () => {
    const board = load("checkout-flow");
    board.edges[0].to = "missing";
    const result = await renderBoard(board);
    expect(result.ok).toBe(false);
    expect(result.scene).toBeUndefined();
    expect(result.issues).toEqual([
      { path: "edges[0].to", message: "edge `e1` to `missing`, which is not a node id" },
    ]);
  });

  test("returns issues and no scene when a quote does not match", async () => {
    const board = load("checkout-flow");
    board.sources[0].quote = "not in the file";
    const result = await renderBoard(board, { checkSourcesRoot: repoRoot });
    expect(result.ok).toBe(false);
    expect(result.scene).toBeUndefined();
    expect(result.issues.map((i) => i.path)).toEqual(["sources[0].quote"]);
  });

  test("draws a stale board when asked, marked unchecked and reported stale", async () => {
    const board = load("checkout-flow");
    board.sources[0].quote = "not in the file";
    const result = await renderBoard(board, {
      checkSourcesRoot: repoRoot,
      onStaleSources: "render",
    });
    expect(result.ok).toBe(true);
    expect(result.stale).toBe(true);
    expect(result.staleIssues?.map((i) => i.path)).toEqual(["sources[0].quote"]);
    expect(result.sourcesChecked).toBeNull();
    expect(statusOf(result.scene)).toBe("Sources NOT checked");
  });

  test("never draws a board that fails the schema, even with onStaleSources render", async () => {
    const board = load("checkout-flow");
    board.edges[0].to = "missing";
    const result = await renderBoard(board, {
      checkSourcesRoot: repoRoot,
      onStaleSources: "render",
    });
    expect(result.ok).toBe(false);
    expect(result.scene).toBeUndefined();
  });

  test("passes warnings about text that looks like real data", async () => {
    const board = load("checkout-flow");
    board.nodes[0].label = "Email receipt to jane@example.com";
    const result = await renderBoard(board, { checkSourcesRoot: repoRoot });
    expect(result.ok).toBe(true);
    expect(otherWarnings(result.warnings)).toEqual([
      expect.stringMatching(/^nodes\[0\]\.label .*email address/),
    ]);
  });

  test("rejects an unknown output format", async () => {
    const result = await renderBoard(load("checkout-flow"), { to: "figjam" as "excalidraw" });
    expect(result.issues[0]?.message).toMatch(/unknown output format/);
  });

  test("lays out in a worker when asked, with the same scene", async () => {
    const [inline, worker] = await Promise.all([
      renderBoard(load("order-state-machine")),
      renderBoard(load("order-state-machine"), { workerTimeoutMs: 20_000 }),
    ]);
    expect(worker.scene).toEqual(inline.scene);
  }, 30_000);
});

describe("validateBoard", () => {
  test("passes the example with checked sources", async () => {
    const result = await validateBoard(load("order-state-machine"), { checkSourcesRoot: repoRoot });
    expect(result.ok).toBe(true);
  });
});

/**
 * A handler that checks six things one after another, each check turning away with an error:
 * a long chain that lays out much wider than tall when it runs right.
 */
function checkChain(direction?: "right" | "down"): Record<string, unknown> {
  const nodes: Array<Record<string, unknown>> = [
    { id: "start", kind: "step", label: "Cancel the application", sourceIds: ["s"] },
  ];
  const edges: Array<Record<string, unknown>> = [];
  let previous = "start";
  for (let i = 1; i <= 6; i++) {
    nodes.push({
      id: `d${i}`,
      kind: "decision",
      label: `Does the application pass check ${i} before it can be cancelled?`,
      sourceIds: ["s"],
    });
    nodes.push({
      id: `f${i}`,
      kind: "fact",
      label: `400 CHECK_${i}_FAILED: the application cannot be cancelled`,
      sourceIds: ["s"],
    });
    edges.push({ id: `e${i}`, from: previous, to: `d${i}` });
    edges.push({ id: `x${i}`, from: `d${i}`, to: `f${i}`, label: "no" });
    previous = `d${i}`;
  }
  nodes.push({ id: "done", kind: "state", label: "Cancelled", sourceIds: ["s"] });
  edges.push({ id: "e-done", from: previous, to: "done", label: "yes" });
  return {
    schemaVersion: 1,
    title: "Cancel",
    question: "What does cancelling check?",
    ...(direction ? { direction } : {}),
    nodes,
    edges,
    sources: [{ id: "s", path: "src/cancel.ts", line: 1, quote: "if (!application) throw" }],
  };
}

const WIDE =
  /lays out \d+×\d+ px; a long chain reads better top to bottom: set "direction": "down"/;

describe("a board's own direction", () => {
  test("a long chain with no direction gets a warning that suggests down", async () => {
    const result = await renderBoard(checkChain());
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.warnings).toContainEqual(expect.stringMatching(WIDE));
  });

  test("the same chain set to down lays out top to bottom, narrower, with no warning", async () => {
    const right = await renderBoard(checkChain());
    const down = await renderBoard(checkChain("down"));
    expect(down.warnings.some((w) => WIDE.test(w))).toBe(false);
    const width = (r: typeof right) =>
      (r.scene?.elements ?? []).reduce((max, e) => Math.max(max, e.x + e.width), 0);
    expect(width(down)).toBeLessThan(width(right));
    expect(width(down)).toBeLessThan(3000);
  });

  test("a direction given when rendering wins over the board's, and silences the warning", async () => {
    const forced = await renderBoard(checkChain("down"), { direction: "right" });
    const right = await renderBoard(checkChain());
    expect(JSON.stringify(forced.scene?.elements)).toBe(JSON.stringify(right.scene?.elements));
    expect(forced.warnings.some((w) => WIDE.test(w))).toBe(false);
  });

  test("an overview board with screens is wide by design and never warned", async () => {
    const board = checkChain() as { nodes: Array<Record<string, unknown>> };
    board.nodes[0] = {
      id: "start",
      kind: "screen",
      label: "Cancel",
      ref: "web:cancel",
      platform: "web",
      layoutFrom: "code",
      sourceIds: ["s"],
    };
    const result = await renderBoard(board);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.warnings.some((w) => WIDE.test(w))).toBe(false);
  });
});

describe("translations", () => {
  async function translate(board: unknown, lang: string, prefix: string) {
    const parsed = parseBoard(board);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const entries = new Map<string, { text: string; from: string }>();
    for (const item of translatableTexts(parsed.value)) {
      entries.set(item.key, { text: `${prefix} ${item.text}`, from: await sourceHash(item.text) });
    }
    return buildTranslation(parsed.value, lang, entries);
  }

  test("draws each translation as a patch of the one source scene, with its coverage", async () => {
    const board = load("checkout-flow");
    const plain = await renderBoard(board, { checkSourcesRoot: repoRoot });
    const result = await renderBoard(board, {
      checkSourcesRoot: repoRoot,
      translations: [await translate(board, "ja", "訳"), await translate(board, "vi", "Dịch")],
    });
    // The source scene is the one drawn without translations.
    expect(result.scene).toEqual(plain.scene);
    expect(Object.keys(result.translations ?? {})).toEqual(["ja", "vi"]);
    const ja = result.translations?.ja;
    expect(ja?.coverage.missing).toBe(0);
    expect(ja?.coverage.fresh).toBe(ja?.coverage.total);
    const ids = new Set(plain.scene?.elements.map((e) => e.id));
    for (const element of ja?.elements ?? []) expect(ids.has(element.id)).toBe(true);
    const title = ja?.elements.find((e) => e.id === "title") as { text?: string } | undefined;
    expect(title?.text).toContain("訳");
    // Japanese draws the board's own words in Japanese; Vietnamese has none and keeps English.
    const status = (lang: "ja" | "vi") =>
      (
        result.translations?.[lang]?.elements.find((e) => e.id === "title-status") as
          | { text?: string }
          | undefined
      )?.text;
    expect(status("ja")).toBe("作業ツリーでソースを検証済み");
    expect(status("vi")).toBeUndefined();
    expect(otherWarnings(result.warnings)).toEqual([]);
  });

  test("draws at most a board's limit of translations, and names the ones left out", async () => {
    const board = load("checkout-flow");
    const langs = ["zh", "vi", "pt", "ko", "ja", "it", "fr", "es", "en", "de"];
    const result = await renderBoard(board, {
      checkSourcesRoot: repoRoot,
      translations: await Promise.all(langs.map((lang) => translate(board, lang, lang))),
    });
    expect(Object.keys(result.translations ?? {}).sort()).toEqual(
      ["de", "en", "es", "fr", "it", "ja", "ko", "pt"].slice(0, LIMITS.translationsPerBoard),
    );
    expect(result.warnings).toContain(
      `2 translation(s) not drawn, more than ${LIMITS.translationsPerBoard} per board: vi, zh`,
    );
  }, 60_000);

  test("without translations the result has no translations field", async () => {
    const result = await renderBoard(load("checkout-flow"), { checkSourcesRoot: repoRoot });
    expect("translations" in result).toBe(false);
  });
});
