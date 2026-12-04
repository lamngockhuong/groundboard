import { readFileSync } from "node:fs";
import path from "node:path";
import { sourceHash } from "@groundboard/schema";
import { describe, expect, it } from "vitest";
import type { AtlasBoard, AtlasIndex } from "../src/api.ts";
import { filterBoards } from "../src/atlas-nav.ts";
import {
  applyPatch,
  atlasCoverage,
  atlasIn,
  boardTitleIn,
  languageName,
  pickerValue,
  resolveContentLang,
  toBoardTranslations,
  translationStates,
  withContentOf,
  withOriginals,
  withUntranslated,
} from "../src/content-lang.ts";
import type { LibraryEntry } from "../src/library.ts";
import { buildLibraryIndex, withLibraryTranslations } from "../src/library-index.ts";
import { paletteCommands, searchPalette } from "../src/palette.ts";

const board = (slug: string, title: string, extra: Partial<AtlasBoard> = {}): AtlasBoard => ({
  slug,
  title,
  kind: "screen",
  status: "ok",
  layoutFrom: [],
  tags: [],
  uncheckedSources: 0,
  grounding: { code: 0, spec: 0, none: 0 },
  specOnly: [],
  specOnlyTruncated: false,
  staleSourceIds: [],
  warnings: [],
  issues: [],
  ...extra,
});

const coverage = (fresh: number, stale: number, missing: number) => ({
  total: fresh + stale + missing,
  fresh,
  stale,
  missing,
});

const atlas: AtlasIndex = {
  boards: [
    board("web--cart", "Cart", {
      lang: "en",
      translations: { ja: { title: "カート", coverage: coverage(3, 0, 0) } },
    }),
    board("web--checkout", "Checkout", {
      lang: "en",
      translations: { ja: { coverage: coverage(1, 2, 1) } },
    }),
    board("web--profile", "Profile", { lang: "en" }),
  ],
  refs: [
    {
      ref: "web:cart",
      definedIn: [{ slug: "web--cart", nodeId: "cart", label: "Cart", labels: { ja: "カート" } }],
      usedIn: [],
    },
    { ref: "web:profile", definedIn: [{ slug: "web--profile", nodeId: "p" }], usedIn: [] },
  ],
  problems: [],
  languages: ["ja"],
};

describe("toBoardTranslations", () => {
  it("keeps languages with a code and a patch, and elements with a string id", () => {
    const read = toBoardTranslations({
      ja: {
        elements: [{ id: "a", text: "あ" }, { text: "no id" }, "x", { id: 3 }],
        coverage: { total: 2, fresh: 1, stale: "1", missing: -1 },
        overflow: [{ id: "a", part: "label" }, { id: 1 }],
        untranslated: ["node:b", 7],
      },
      "not a code": { elements: [] },
      vi: { elements: "nope" },
    });
    expect(Object.keys(read)).toEqual(["ja"]);
    expect(read.ja?.elements).toEqual([{ id: "a", text: "あ" }]);
    expect(read.ja?.coverage).toEqual({ total: 2, fresh: 1, stale: 0, missing: 0 });
    expect(read.ja?.overflow).toEqual([{ id: "a", part: "label" }]);
    expect(read.ja?.untranslated).toEqual(["node:b"]);
    expect(toBoardTranslations(null)).toEqual({});
  });

  it("runs the elements through the check it is given", () => {
    const read = toBoardTranslations({ ja: { elements: [{ id: "a" }, { id: "b" }] } }, (e) =>
      e.slice(1),
    );
    expect(read.ja?.elements).toEqual([{ id: "b" }]);
  });
});

describe("applyPatch and withContentOf", () => {
  const scene = [
    { id: "a", type: "text", text: "Hello", x: 0, version: 3 },
    { id: "b", type: "rectangle", x: 10, version: 1 },
  ];

  it("puts each patched element in place of the one of the same id", () => {
    const shown = applyPatch(scene, [
      { id: "a", type: "text", text: "こんにちは", x: 2 },
      { id: "z" },
    ]);
    expect(shown.map((e) => e.id)).toEqual(["a", "b"]);
    expect(shown[0]).toMatchObject({ text: "こんにちは", x: 2 });
    expect(shown[1]).toBe(scene[1]);
    expect(applyPatch(scene, [])).toEqual(scene);
  });

  it("copies content onto the canvas but keeps what the reader chose", () => {
    const canvas = [
      { id: "a", type: "text", text: "Hello", x: 0, fontFamily: 2, isDeleted: true, version: 9 },
      { id: "b", type: "rectangle", x: 10, locked: true, version: 4 },
    ];
    const target = [
      {
        id: "a",
        type: "text",
        text: "こんにちは",
        x: 5,
        fontFamily: 5,
        isDeleted: false,
        version: 1,
      },
      { id: "b", type: "rectangle", x: 10, locked: false, version: 1 },
    ];
    const next = withContentOf(canvas, target);
    expect(next[0]).toMatchObject({ text: "こんにちは", x: 5, fontFamily: 2, isDeleted: true });
    expect((next[0] as { version: number }).version).toBe(10);
    // Only kept keys differ: the element is left as it is.
    expect(next[1]).toBe(canvas[1]);
    expect(withContentOf(canvas, canvas)).toBe(canvas);
  });

  it("leaves a box the reader moved where it is, unless asked to put everything back", () => {
    const moved = [
      { id: "box", type: "rectangle", x: 300, y: 40, customData: { label: "Pay" }, version: 2 },
      { id: "box/underline", type: "line", x: 300, width: 20, version: 1 },
      { id: "frame", type: "frame", x: 0, name: "Checkout", version: 1 },
    ];
    const target = [
      { id: "box", type: "rectangle", x: 10, y: 10, customData: { label: "支払う" }, version: 1 },
      { id: "box/underline", type: "line", x: 10, width: 36, version: 1 },
      { id: "frame", type: "frame", x: 0, name: "購入手続き", version: 1 },
    ];
    const content = withContentOf(moved, target);
    expect(content[0]).toMatchObject({ x: 300, y: 40, customData: { label: "支払う" } });
    // What follows text is placed with the text, as the render draws it.
    expect(content[1]).toMatchObject({ x: 10, width: 36 });
    expect(content[2]).toMatchObject({ name: "購入手続き" });
    expect(withContentOf(moved, target, { all: true })[0]).toMatchObject({ x: 10, y: 10 });
  });
});

describe("translationStates", () => {
  it("reads the states the server marked, and nothing else", () => {
    expect(
      translationStates({
        customData: {
          groundboard: { translation: { label: "fresh", detail: "stale", action: "odd" } },
        },
      }),
    ).toEqual({ label: "fresh", detail: "stale" });
    expect(translationStates({ customData: null })).toEqual({});
  });
});

describe("pickerValue", () => {
  it("shows the chosen language when listed, and the original for the board's own", () => {
    expect(pickerValue("ja", ["ja", "vi"], "vi")).toBe("ja");
    expect(pickerValue("vi", ["ja", "vi"], "vi")).toBe("source");
    expect(pickerValue("ko", ["ja"], "vi")).toBe("source");
    expect(pickerValue("source", ["ja"], undefined)).toBe("source");
  });
});

describe("withUntranslated", () => {
  it("marks the selected items the translation names as untranslated, and only those", () => {
    const citations = [
      { nodeId: "a" },
      { nodeId: "e", edgeId: "e" },
      { nodeId: "t", column: "status" },
      { nodeId: "b", translation: { label: "fresh" as const } },
      { nodeId: "c" },
    ];
    const marked = withUntranslated(citations, ["node:a", "edge:e", "column:t/status", "node:b"]);
    expect(marked.map((c) => c.translation)).toEqual([
      { label: "missing" },
      { label: "missing" },
      { label: "missing" },
      { label: "fresh" },
      undefined,
    ]);
    expect(withUntranslated(citations, [])).toBe(citations);
  });
});

describe("withOriginals", () => {
  it("adds the texts as written where they differ from the ones shown", () => {
    const shown = [
      { nodeId: "a", label: "カート", detail: "same" },
      { nodeId: "e", edgeId: "e", label: "送信" },
      { nodeId: "x", label: "only shown" },
    ];
    const source = [
      { nodeId: "a", label: "Cart", detail: "same" },
      { nodeId: "e", edgeId: "e", label: "送信" },
    ];
    const out = withOriginals(shown, source);
    expect(out[0]?.original).toEqual({ label: "Cart" });
    expect(out[1]).toBe(shown[1]);
    expect(out[2]).toBe(shown[2]);
  });
});

describe("resolveContentLang", () => {
  it("keeps the reader's pick while the atlas has it, else follows the interface", () => {
    expect(resolveContentLang("source", "ja", ["ja"])).toBe("source");
    expect(resolveContentLang("ja", "en", ["ja"])).toBe("ja");
    expect(resolveContentLang("vi", "ja", ["ja"])).toBe("ja");
    expect(resolveContentLang(null, "ja", ["ja"])).toBe("ja");
    expect(resolveContentLang(null, "vi", ["ja"])).toBe("source");
    expect(resolveContentLang(null, "en", [])).toBe("source");
  });
});

describe("languageName", () => {
  it("names a language in itself", () => {
    expect(languageName("ja")).toBe("日本語");
    expect(languageName("vi")).toBe("Tiếng Việt");
    expect(languageName("zz")).toBe("zz");
  });
});

describe("atlasIn", () => {
  it("shows the titles and labels of current translations, keeping the titles as written", () => {
    const shown = atlasIn(atlas, "ja");
    expect(shown?.boards.map((b) => b.title)).toEqual(["カート", "Checkout", "Profile"]);
    expect(shown?.boards[0]?.sourceTitle).toBe("Cart");
    expect(shown?.boards[1]).toBe(atlas.boards[1]);
    expect(shown?.refs[0]?.definedIn[0]?.label).toBe("カート");
    expect(shown?.refs[1]).toBe(atlas.refs[1]);
    expect(boardTitleIn(atlas.boards[0] as AtlasBoard, "source")).toBe("Cart");
  });

  it("is the same atlas as written, or in a language no board has", () => {
    expect(atlasIn(atlas, "source")).toBe(atlas);
    expect(atlasIn(atlas, "vi")).toBe(atlas);
    expect(atlasIn(null, "ja")).toBeNull();
  });

  it("still finds a board by its title as written", () => {
    const shown = atlasIn(atlas, "ja") as AtlasIndex;
    expect(filterBoards(shown.boards, "cart").map((b) => b.slug)).toEqual(["web--cart"]);
    expect(filterBoards(shown.boards, "カート").map((b) => b.slug)).toEqual(["web--cart"]);
    const groups = searchPalette("cart", { atlas: shown, nodes: [] });
    expect(groups[0]?.items.map((i) => i.type === "board" && i.board.slug)).toContain("web--cart");
  });
});

describe("atlasCoverage", () => {
  it("adds up every board's counts and names the boards out of date", () => {
    expect(atlasCoverage(atlas, "ja")).toEqual({
      total: 7,
      fresh: 4,
      stale: 2,
      missing: 1,
      staleBoards: ["web--checkout"],
      untranslated: 1,
    });
  });
});

describe("paletteCommands for the content language", () => {
  it("offers each language but the one shown, the text as written included", () => {
    const commands = paletteCommands({
      boardCount: 1,
      boardOnScreen: true,
      twoPanes: true,
      languages: ["ja", "vi"],
      contentLang: "ja",
    });
    expect(commands.map((c) => (c.id === "contentLang" ? c.lang : c.id))).toEqual(["source", "vi"]);
    expect(paletteCommands({ boardCount: 1, boardOnScreen: true, twoPanes: true })).toEqual([]);
  });
});

describe("withLibraryTranslations", () => {
  const text = readFileSync(
    path.resolve(import.meta.dirname, "../../../examples/checkout-flow.board.json"),
    "utf8",
  );
  const raw: Record<string, unknown> = { ...JSON.parse(text), lang: "en" };

  it("lists the stored translations with their counts, titles and labels", async () => {
    const title = raw.title as string;
    const label = "Check the cart is ready";
    const entry: LibraryEntry = {
      slug: "checkout-flow",
      input: { type: "board", board: raw } as LibraryEntry["input"],
      openedAt: 0,
      translations: {
        ja: {
          schemaVersion: 1,
          lang: "ja",
          board: { title: { text: "チェックアウト", from: await sourceHash(title) } },
          nodes: { "n-ready": { label: { text: "カートを確認", from: await sourceHash(label) } } },
        },
        // Stored under a language its own `lang` contradicts: left out.
        vi: { schemaVersion: 1, lang: "ja" },
      },
    };
    const index = await withLibraryTranslations(buildLibraryIndex([entry]), [entry]);
    expect(index.languages).toEqual(["ja"]);
    const listed = index.boards[0];
    expect(listed?.lang).toBe("en");
    expect(listed?.translations?.ja?.title).toBe("チェックアウト");
    expect(listed?.translations?.ja?.coverage.fresh).toBe(2);
    expect(Object.keys(listed?.translations ?? {})).toEqual(["ja"]);
    // The search text gains the current translation of the node it belongs to.
    const ready = listed?.search?.find((e) => e.nodeId === "n-ready");
    expect(ready?.text.split("\n")[0]).toBe(label);
    expect(ready?.texts).toEqual({ ja: "カートを確認" });
  });

  it("says no language when nothing is translated", async () => {
    const entry: LibraryEntry = {
      slug: "checkout-flow",
      input: { type: "board", board: raw } as LibraryEntry["input"],
      openedAt: 0,
    };
    expect((await withLibraryTranslations(buildLibraryIndex([entry]), [entry])).languages).toEqual(
      [],
    );
  });
});
