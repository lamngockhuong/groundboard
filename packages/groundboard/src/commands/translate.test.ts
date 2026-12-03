import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseBoard, sourceHash } from "@groundboard/schema";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { buildAtlas } from "../atlas.ts";
import { run } from "./index.ts";
import type { CliIO } from "./io.ts";
import { withLang } from "./translate.ts";

const fixtures = path.resolve(import.meta.dirname, "../../../../examples/fixtures");

let root: string;
let dir: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "groundboard-translate-")));
  dir = path.join(root, ".groundboard");
  cpSync(path.join(fixtures, ".groundboard"), dir, { recursive: true });
  // The atlas as a team has it before translating: no board says its language, none has a
  // translation. The example atlas has both, to show them.
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (/^[^.]+\.[a-z]{2,3}(-[A-Z]{2})?\.json$/.test(name)) rmSync(file);
    else if (name.endsWith(".board.json")) {
      writeFileSync(file, readFileSync(file, "utf8").replace(/\n {2}"lang": "[^"]+",/, ""));
    }
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function capture(stdin = ""): CliIO & { out: string; err: string } {
  const io = {
    out: "",
    err: "",
    cwd: root,
    readStdin: async () => stdin,
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

async function translate(args: string[], stdin = "") {
  const io = capture(stdin);
  const code = await run(["translate", ...args], io);
  return { code, out: io.out, err: io.err };
}

interface Pending {
  slug: string;
  lang: string;
  sourceLang: string | null;
  remaining: number;
  entries: Array<{
    key: string;
    from: string;
    source: string;
    kind: string;
    context?: string;
    previous?: string;
    max: number;
  }>;
}

async function pending(slug: string, lang = "ja", extra: string[] = []): Promise<Pending> {
  const result = await translate(["pending", slug, "--lang", lang, ...extra]);
  expect(result.code, result.err).toBe(0);
  return JSON.parse(result.out) as Pending;
}

/** Merges a translation of each pending entry made by `text`, through stdin. */
async function mergeAll(slug: string, text: (source: string) => string, lang = "ja") {
  const { entries } = await pending(slug, lang);
  const input = {
    slug,
    entries: entries.map((e) => ({ key: e.key, from: e.from, text: text(e.source) })),
  };
  return translate(["merge", "--lang", lang, "-"], JSON.stringify(input));
}

const boardFile = (slug: string) => path.join(dir, `${slug}.board.json`);
const read = (file: string) => readFileSync(file, "utf8");

describe("translate pending", () => {
  test("lists every text of a board with its hash, kind and context, in board order", async () => {
    const result = await pending("api--orders");
    expect(result.slug).toBe("api--orders");
    expect(result.sourceLang).toBeNull();
    expect(result.remaining).toBe(result.entries.length);
    expect(result.entries[0]).toMatchObject({ key: "board.title", kind: "board title" });
    const endpoint = result.entries.find((e) => e.kind === "endpoint");
    expect(endpoint?.context).toMatch(/^(?:GET|POST|PUT|PATCH|DELETE) \//);
    for (const entry of result.entries) {
      expect(entry.from).toBe(await sourceHash(entry.source));
    }
  });

  test("says when the board does not give its language, and limits the list", async () => {
    const result = await translate(["pending", "api--orders", "--lang", "ja", "--limit", "2"]);
    expect(result.err).toContain("does not say its language");
    const body = JSON.parse(result.out) as Pending;
    expect(body.entries).toHaveLength(2);
    expect(body.remaining).toBeGreaterThan(2);
  });

  test("after a merge lists only what changed, with the previous translation", async () => {
    expect((await mergeAll("api--orders", (s) => `訳 ${s}`)).code).toBe(0);
    expect((await pending("api--orders")).entries).toEqual([]);
    const file = boardFile("api--orders");
    writeFileSync(file, read(file).replace('"Orders API"', '"Orders HTTP API"'));
    const after = await pending("api--orders");
    expect(after.entries).toHaveLength(1);
    expect(after.entries[0]).toMatchObject({
      key: "board.title",
      source: "Orders HTTP API",
      previous: "訳 Orders API",
    });
  });

  test("refuses a missing board, a bad slug and a bad language", async () => {
    expect((await translate(["pending", "nope", "--lang", "ja"])).code).toBe(2);
    expect((await translate(["pending", "../x", "--lang", "ja"])).code).toBe(2);
    expect((await translate(["pending", "api--orders", "--lang", "Japanese"])).code).toBe(2);
    expect((await translate(["pending", "api--orders"])).code).toBe(2);
  });
});

describe("translate merge", () => {
  test("writes keys in board order, the same bytes each time, never touching the board", async () => {
    const before = read(boardFile("api--orders"));
    const first = await mergeAll("api--orders", (s) => `訳 ${s}`);
    expect(first.code, first.err).toBe(0);
    expect(first.out).toMatch(/^wrote api--orders\.ja\.json: \d+ entries merged/);
    const file = path.join(dir, "api--orders.ja.json");
    const written = read(file);
    expect(written.endsWith("}\n")).toBe(true);
    expect(written).toContain('\n  "schemaVersion": 1,\n  "lang": "ja",');
    // The same input again gives the same bytes.
    const { entries } = await pending("api--orders");
    expect(entries).toEqual([]);
    const again = JSON.parse(written);
    writeFileSync(file, "");
    rmSync(file);
    await mergeAll("api--orders", (s) => `訳 ${s}`);
    expect(read(file)).toBe(written);
    expect(JSON.parse(read(file))).toEqual(again);
    expect(read(boardFile("api--orders"))).toBe(before);
    // The atlas reads it as a complete, current translation.
    const atlas = await buildAtlas(dir, root);
    const coverage = atlas.boards.find((b) => b.slug === "api--orders")?.translations?.ja?.coverage;
    expect(coverage?.fresh).toBe(coverage?.total);
  });

  test("refuses a stale hash, an unknown key, empty and data-like text, and writes the rest", async () => {
    const { entries } = await pending("api--orders");
    const [title, question, third] = entries;
    if (!title || !question || !third) throw new Error("the fixture has too few texts");
    const input = {
      slug: "api--orders",
      entries: [
        { key: title.key, from: "000000000000", text: "古い" },
        { key: "nodes.nope.label", from: title.from, text: "なし" },
        { key: question.key, from: question.from, text: "   " },
        { key: third.key, from: third.from, text: "連絡先 someone@example.com" },
        ...entries.slice(3).map((e) => ({ key: e.key, from: e.from, text: `訳 ${e.source}` })),
      ],
    };
    const result = await translate(["merge", "--lang", "ja", "-"], JSON.stringify(input));
    expect(result.code).toBe(3);
    expect(result.err).toContain(`refused: ${title.key}: the text changed since it was read`);
    expect(result.err).toContain("refused: nodes.nope.label: the board has no such text");
    expect(result.err).toContain(`refused: ${question.key}: the translation is empty`);
    expect(result.err).toContain(`refused: ${third.key}: it looks like it contains an email`);
    expect(result.err).not.toContain("someone@example.com");
    expect(result.out).toContain("4 refused");
    const after = await pending("api--orders");
    expect(after.entries.map((e) => e.key)).toEqual([title.key, question.key, third.key]);
  });

  test("drops keys of text the board no longer has, and keeps a translation written since", async () => {
    expect((await mergeAll("api--orders", (s) => `訳 ${s}`)).code).toBe(0);
    const file = path.join(dir, "api--orders.ja.json");
    const json = JSON.parse(read(file));
    json.nodes.gone = { label: { text: "消えた", from: "0123456789ab" } };
    writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
    const boardText = read(boardFile("api--orders"));
    writeFileSync(boardFile("api--orders"), boardText.replace('"Orders API"', '"Orders"'));
    const result = await mergeAll("api--orders", () => "注文");
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain("1 entry for text the board no longer has dropped");
    const merged = JSON.parse(read(file));
    expect(merged.nodes.gone).toBeUndefined();
    expect(merged.board.title.text).toBe("注文");
    // Every other translation was kept.
    expect(merged.board.question.text).toMatch(/^訳 /);
  });

  test("refuses input for another language, an invalid file on disk, and the board's own language", async () => {
    const wrongLang = await translate(
      ["merge", "--lang", "ja", "-"],
      JSON.stringify({ slug: "api--orders", lang: "vi", entries: [] }),
    );
    expect(wrongLang.code).toBe(2);
    expect((await translate(["merge", "--lang", "ja", "-"], "{")).code).toBe(3);
    expect(
      (await translate(["merge", "--lang", "ja", "-"], JSON.stringify({ slug: "api--orders" })))
        .code,
    ).toBe(3);
    const [first] = (await pending("api--orders")).entries;
    if (!first) throw new Error("the fixture has no text");
    writeFileSync(path.join(dir, "api--orders.ja.json"), "{");
    const broken = await translate(
      ["merge", "--lang", "ja", "-"],
      JSON.stringify({
        slug: "api--orders",
        entries: [{ key: first.key, from: first.from, text: "注文" }],
      }),
    );
    expect(broken.code).toBe(1);
    expect(broken.err).toContain("api--orders.ja.json is not valid JSON; fix or delete it");
    expect(read(path.join(dir, "api--orders.ja.json"))).toBe("{");
    // pending refuses it too, rather than offering every text again.
    expect((await translate(["pending", "api--orders", "--lang", "ja"])).code).toBe(3);
    expect((await translate(["set-lang", "ja", "api--cart"])).code).toBe(0);
    const own = await translate(
      ["merge", "--lang", "ja", "-"],
      JSON.stringify({ slug: "api--cart", entries: [] }),
    );
    expect(own.code).toBe(2);
    expect(own.err).toContain("is written in ja already");
  });
});

describe("translate set-lang", () => {
  const board = {
    schemaVersion: 1,
    title: "T",
    question: "Q",
    nodes: [{ id: "a", kind: "note", label: "A" }],
    edges: [],
    sources: [],
  };

  test("adds exactly one line after schemaVersion, in the file's own spacing", () => {
    for (const indent of [2, 4]) {
      const text = `${JSON.stringify(board, null, indent)}\n`;
      const next = withLang(text, board, "vi") as string;
      const pad = " ".repeat(indent);
      expect(next).toBe(text.replace(`${pad}"title"`, `${pad}"lang": "vi",\n${pad}"title"`));
      expect(next.split("\n").length).toBe(text.split("\n").length + 1);
    }
    const oneLine = JSON.stringify(board);
    expect(withLang(oneLine, board, "vi")).toBe(oneLine.replace('"title"', '"lang":"vi","title"'));
  });

  test("refuses a file where schemaVersion is not followed by another member", () => {
    const last = { title: "T", schemaVersion: 1 };
    expect(withLang(JSON.stringify(last), last, "vi")).toBeUndefined();
  });

  test("sets every board's language once, leaves one that says another, and keeps the rest of each file", async () => {
    const before = read(boardFile("web--checkout"));
    const other = boardFile("api--orders");
    writeFileSync(
      other,
      read(other).replace('"schemaVersion": 1,', '"schemaVersion": 1,\n  "lang": "en",'),
    );
    const result = await translate(["set-lang", "vi"]);
    expect(result.code).toBe(3);
    expect(result.err).toContain("skipped: api--orders.board.json says it is written in en");
    expect(result.out).toMatch(/^"lang": "vi" added to \d+ board\(s\), 1 skipped\n$/);
    const after = read(boardFile("web--checkout"));
    expect(after).toBe(
      before.replace('"schemaVersion": 1,\n', '"schemaVersion": 1,\n  "lang": "vi",\n'),
    );
    const parsed = parseBoard(JSON.parse(after));
    expect(parsed.ok && parsed.value.lang).toBe("vi");
    // Running it again changes nothing.
    const again = await translate(["set-lang", "vi", "web--checkout"]);
    expect(again.code).toBe(0);
    expect(again.out).toBe('"lang": "vi" added to 0 board(s), 1 said so already\n');
    expect(read(boardFile("web--checkout"))).toBe(after);
  });
});

describe("translate status", () => {
  test("reports each board's coverage, orphans and overflow, and totals, exiting 0", async () => {
    await translate(["set-lang", "en"]);
    expect((await mergeAll("api--orders", (s) => `訳 ${s}`)).code).toBe(0);
    const longText = "とても長い説明文".repeat(60);
    const { entries } = await pending("web--checkout");
    const button = entries.find((e) => e.kind === "button element");
    if (!button) throw new Error("the fixture has no button");
    await translate(
      ["merge", "--lang", "ja", "-"],
      JSON.stringify({
        slug: "web--checkout",
        entries: [{ key: button.key, from: button.from, text: longText.slice(0, button.max) }],
      }),
    );
    const text = await translate(["status"]);
    expect(text.code).toBe(0);
    // A prefixed translation of every text may itself be too long somewhere: only counted.
    expect(text.out).toMatch(
      /^api--orders \(en\)\n {2}ja: (\d+)\/\1 current, 0 out of date, 0 missing(?:, \d+ too long for their box)?\n/m,
    );
    expect(text.out).toMatch(
      /^web--checkout \(en\)\n {2}ja: 1\/\d+ current, 0 out of date, \d+ missing, 1 too long for their box$/m,
    );
    // Which text runs past its box, by its key, so the wording to shorten is known.
    expect(text.out).toContain(`1 too long for their box\n    too long: ${button.key}\n`);
    expect(text.out).toMatch(/^total ja: \d+\/\d+ current/m);

    const json = JSON.parse((await translate(["status", "--json", "--no-overflow"])).out);
    expect(json.languages).toEqual(["ja"]);
    const orders = json.boards.find((b: { slug: string }) => b.slug === "api--orders");
    expect(orders.lang).toBe("en");
    expect(orders.translations.ja.missing).toBe(0);
    expect(orders.translations.ja.overflow).toBeUndefined();
    // The same counts as the atlas index.
    const atlas = await buildAtlas(dir, root);
    for (const board of json.boards) {
      const indexed = atlas.boards.find((b) => b.slug === board.slug)?.translations?.ja?.coverage;
      const { orphans: _o, ...coverage } = board.translations.ja;
      if (indexed) expect(coverage).toEqual(indexed);
      else expect(coverage.fresh).toBe(0);
    }
  }, 60_000);

  test("with no translation says so, and --lang lists one language for every board", async () => {
    const none = await translate(["status", "--no-overflow"]);
    expect(none.code).toBe(0);
    expect(none.out).toContain("no translations yet");
    const ja = JSON.parse((await translate(["status", "--lang", "ja", "--json"])).out);
    expect(ja.languages).toEqual(["ja"]);
    expect(ja.totals.ja.fresh).toBe(0);
    expect(ja.totals.ja.missing).toBe(ja.totals.ja.total);
  });
});
