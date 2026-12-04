import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { missingFlowPlaces, missingFlowSet } from "../src/flow-hints.ts";
import {
  clearEntries,
  type LibraryEntry,
  listEntries,
  removeEntry,
  saveEntries,
} from "../src/library.ts";
import { buildLibraryIndex, slugFor, withLibraryTranslations } from "../src/library-index.ts";
import { renderBoardLocally } from "../src/local-render.ts";
import { renderBoard } from "../src/render-client.ts";
import { loadSamples, SAMPLE_START, samplesFrom } from "../src/samples.ts";

const board = (): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      path.resolve(import.meta.dirname, "../../../examples/checkout-flow.board.json"),
      "utf8",
    ),
  );

const entry = (slug: string, input: LibraryEntry["input"]): LibraryEntry => ({
  slug,
  input,
  openedAt: 1,
});

describe("slugFor", () => {
  it("names a board after its file, without the suffix", () => {
    expect(slugFor("overview-web.board.json", "Shop")).toBe("overview-web");
    expect(slugFor("flow.excalidraw", "x")).toBe("flow");
    expect(slugFor("Đặt hàng (v2).json", "x")).toBe("Dat-hang-v2");
  });

  it("names a pasted board after its title, and falls back to a fixed name", () => {
    expect(slugFor(undefined, "Place order: web")).toBe("Place-order-web");
    expect(slugFor(undefined, "…")).toBe("board");
    expect(slugFor("x".repeat(150), "t")).toHaveLength(100);
  });
});

describe("loadSamples", () => {
  const sampleDir = path.resolve(import.meta.dirname, "../../../examples/fixtures/.groundboard");

  it("gives each sample board the translation files beside it, by language", async () => {
    const files = readdirSync(sampleDir);
    const withJapanese = files
      .filter((f) => f.endsWith(".ja.json"))
      .map((f) => f.slice(0, -".ja.json".length));
    expect(withJapanese).toContain("web--checkout");
    const samples = await loadSamples();
    for (const sample of samples) {
      if (withJapanese.includes(sample.slug)) {
        const file = JSON.parse(
          readFileSync(path.join(sampleDir, `${sample.slug}.ja.json`), "utf8"),
        );
        expect(sample.translations?.ja, sample.slug).toEqual(file);
      } else {
        expect(sample, sample.slug).not.toHaveProperty("translations");
      }
    }
  });

  it("lists Japanese in the samples' index, as the language picker reads it", async () => {
    const samples = await loadSamples();
    const index = await withLibraryTranslations(buildLibraryIndex(samples), samples);
    expect(index.languages).toContain("ja");
    const checkout = index.boards.find((b) => b.slug === "web--checkout");
    expect(checkout?.translations?.ja?.title).toBe("購入手続き画面");
  });

  it("reads only <slug>.<lang>.json files of a board as its translations", async () => {
    const value =
      <T>(v: T) =>
      () =>
        Promise.resolve(v);
    const dir = "../../../examples/fixtures/.groundboard";
    const samples = await samplesFrom(
      {
        [`${dir}/a.board.json`]: value({ title: "A" }),
        [`${dir}/b.board.json`]: value({ title: "B" }),
      },
      {},
      {
        [`${dir}/a.ja.json`]: value({ lang: "ja" }),
        [`${dir}/a.pt-BR.json`]: value({ lang: "pt-BR" }),
        [`${dir}/a.japanese.json`]: value({ lang: "japanese" }),
        [`${dir}/a.board.json`]: value({ title: "A" }),
        [`${dir}/b.overlay.json`]: value({}),
        [`${dir}/publish.json`]: value({}),
        [`${dir}/gone.ja.json`]: value({ lang: "ja" }),
      },
    );
    expect(samples.map((s) => s.slug)).toEqual(["a", "b"]);
    expect(samples[0]?.translations).toEqual({ ja: { lang: "ja" }, "pt-BR": { lang: "pt-BR" } });
    expect(samples[1]).not.toHaveProperty("translations");
  });
});

describe("buildLibraryIndex", () => {
  it("indexes the samples like the server indexes an atlas, with their refs", async () => {
    const samples = await loadSamples();
    expect(samples.map((s) => s.slug)).toContain(SAMPLE_START);
    const index = buildLibraryIndex(samples);
    const kinds = Object.fromEntries(index.boards.map((b) => [b.slug, b.kind]));
    expect(kinds).toMatchObject({
      "overview-web": "overview",
      "web--checkout": "screen",
      "place-order": "flow",
    });
    expect(index.boards.every((b) => b.status === "ok")).toBe(true);
    const checkout = index.refs.find((r) => r.ref === "web:checkout");
    expect(checkout?.definedIn.map((p) => p.slug).sort()).toEqual([
      "overview-web",
      "web--checkout",
    ]);
  });

  it("lists an invalid board with its issues and a scene as a flow", () => {
    const index = buildLibraryIndex([
      entry("broken", { type: "board", board: { title: "Broken", nodes: "no" } }),
      entry("drawing", {
        type: "scene",
        title: "drawing.excalidraw",
        scene: { elements: [], appState: {}, files: {} },
      }),
    ]);
    expect(index.boards).toMatchObject([
      { slug: "broken", title: "Broken", status: "invalid" },
      { slug: "drawing", title: "drawing.excalidraw", kind: "flow", status: "ok" },
    ]);
    expect(index.boards[0]?.issues.length).toBeGreaterThan(0);
    expect(index.boards.some((b) => "search" in b)).toBe(false);
  });

  it("carries a valid board's searchable text, as the server's atlas does", () => {
    const index = buildLibraryIndex([entry("checkout-flow", { type: "board", board: board() })]);
    const search = index.boards[0]?.search ?? [];
    expect(search.length).toBeGreaterThan(1);
    expect(search[0]?.nodeId).toBeUndefined();
    expect(search.find((e) => e.nodeId === "n-ready")?.text).toContain("Check the cart is ready");
  });
});

describe("missing flows in the library index", () => {
  const fixtureEntries = (fixture: string): LibraryEntry[] => {
    const dir = path.resolve(import.meta.dirname, "../../../examples/fixtures", fixture);
    return readdirSync(dir)
      .filter((f) => f.endsWith(".board.json"))
      .map((f) =>
        entry(f.replace(".board.json", ""), {
          type: "board",
          board: JSON.parse(readFileSync(path.join(dir, f), "utf8")),
        }),
      );
  };

  it("flags the same elements as atlas check: eight on the states fixture", () => {
    const index = buildLibraryIndex(fixtureEntries("states/.groundboard"));
    expect([...missingFlowSet(index)]).toEqual([
      "web:users-upload/cancel-validation",
      "web:users-upload/choose-file",
      "web:users-upload/confirm-cancel",
      "web:users-upload/dialog-cancel",
      "web:users-upload/dialog-import",
      "web:users-upload/errors-upload-again",
      "web:users-upload/import",
      "web:users-upload/mismatch-upload-again",
    ]);
  });

  it("counts an element shared by a layout once, under the layout board", () => {
    const index = buildLibraryIndex(fixtureEntries("layouts/.groundboard"));
    expect(index.problems).toEqual([]);
    expect([...missingFlowSet(index)]).toEqual(["web:layout/header-logout"]);
    expect(missingFlowPlaces(index)).toEqual([
      {
        slug: "web--layout",
        title: "Shared layout",
        items: [
          {
            ref: "web:layout/header-logout",
            nodeId: "logout",
            shortRef: "header-logout",
            label: "Log out",
            role: "button",
          },
        ],
      },
    ]);
    const entry = index.refs.find((r) => r.ref === "web:layout/header-logout");
    // The definition carries what the button shows; the screens' copies only point at it.
    expect(entry?.definedIn).toEqual([
      { slug: "web--layout", nodeId: "logout", label: "Log out", role: "button" },
    ]);
    expect(entry?.usedIn.every((u) => u.label === undefined && u.role === undefined)).toBe(true);
    expect(entry?.usedIn.map((u) => u.slug)).toEqual(["web--cart", "web--orders"]);
  });

  it("reports a screen listed as a layout that is not marked as one", () => {
    const entries = fixtureEntries("layouts/.groundboard").map((e) => {
      if (e.slug !== "web--layout" || e.input.type !== "board") return e;
      const board = structuredClone(e.input.board) as { nodes: Array<Record<string, unknown>> };
      delete board.nodes[0]?.layout;
      return { ...e, input: { type: "board" as const, board } };
    });
    expect(buildLibraryIndex(entries).problems.map((p) => p.path)).toEqual(["web:layout"]);
  });

  it("counts a flow step as covering the element", () => {
    const index = buildLibraryIndex(fixtureEntries(".groundboard"));
    expect(index.refs.find((r) => r.ref === "web:checkout/pay-button")?.needsFlow).toBe(true);
    expect(missingFlowSet(index).size).toBe(0);
  });
});

describe("rendering in the browser", () => {
  it("renders every sample board to a scene marked as not checked", async () => {
    for (const sample of await loadSamples()) {
      if (sample.input.type !== "board") continue;
      const result = await renderBoardLocally(sample.input.board);
      expect(result.status, sample.slug).toBe("ok");
    }
  });

  it("returns the schema issues of an invalid board", async () => {
    const result = await renderBoard({ title: "x" });
    expect(result.status).toBe("invalid");
  });

  it("renders a valid board without a Worker, in the page", async () => {
    const result = await renderBoard(board());
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(Array.isArray(result.scene.elements)).toBe(true);
  });
});

describe("library storage", () => {
  it("keeps the list in memory when IndexedDB is unavailable", async () => {
    const a = entry("a", { type: "board", board: board() });
    expect(await saveEntries([a, entry("b", { type: "board", board: board() })])).toBe(false);
    expect((await listEntries()).map((e) => e.slug).sort()).toEqual(["a", "b"]);
    // The same slug replaces the earlier copy.
    await saveEntries([{ ...a, openedAt: 2 }]);
    expect((await listEntries()).find((e) => e.slug === "a")?.openedAt).toBe(2);
    await removeEntry("b");
    expect((await listEntries()).map((e) => e.slug)).toEqual(["a"]);
    await clearEntries();
    expect(await listEntries()).toEqual([]);
  });
});
