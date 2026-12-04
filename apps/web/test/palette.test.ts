import { describe, expect, it } from "vitest";
import type { AtlasBoard, AtlasIndex } from "../src/api.ts";
import {
  type ContentMatch,
  PALETTE_LIMIT,
  type PaletteGroup,
  paletteCommands,
  SNIPPET_CHARS,
  searchPalette,
} from "../src/palette.ts";
import type { BoardNode } from "../src/sources.ts";

const board = (slug: string, title: string, kind: AtlasBoard["kind"] = "screen"): AtlasBoard => ({
  slug,
  title,
  kind,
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
});

const atlas: AtlasIndex = {
  boards: [
    board("place-order", "Place order", "flow"),
    board("web--cart", "My cart"),
    board("web--checkout", "Checkout"),
    board("overview-web", "Web screens", "overview"),
  ],
  refs: [
    { ref: "web:checkout", definedIn: [], usedIn: [] },
    { ref: "web:cart", definedIn: [], usedIn: [] },
  ],
  problems: [],
};

const nodes: BoardNode[] = [
  { nodeId: "pay", kind: "button", label: "Pay now", location: "src/pay.ts:4" },
  { nodeId: "cart-total", kind: "text", label: "Total", location: null },
];

const titles = (groups: PaletteGroup[]) => groups.map((g) => g.title);
const names = (group: PaletteGroup | undefined) =>
  (group?.items ?? []).map((item) =>
    item.type === "board"
      ? item.board.slug
      : item.type === "node"
        ? item.node.nodeId
        : item.type === "ref"
          ? item.ref.ref
          : item.type === "content"
            ? `${item.content.slug}#${item.content.nodeId ?? ""}`
            : item.command.id,
  );

describe("searchPalette", () => {
  it("matches the title or the slug, and refs by name", () => {
    expect(names(searchPalette("cart", { atlas, nodes: [] })[0])).toEqual(["web--cart"]);
    const groups = searchPalette("c", { atlas, nodes: [] });
    expect(titles(groups)).toEqual(["Boards", "Refs"]);
    expect(names(groups[1])).toEqual(["web:checkout", "web:cart"]);
  });

  it("ranks a title that starts with the query above one that contains it", () => {
    const withMore = {
      ...atlas,
      boards: [board("a", "Order history"), board("b", "Orders"), board("c", "Place order")],
    };
    const [boards] = searchPalette("order", { atlas: withMore, nodes: [] });
    expect(names(boards)).toEqual(["a", "b", "c"]);
    const [late] = searchPalette("place", { atlas: withMore, nodes: [] });
    expect(names(late)).toEqual(["c"]);
  });

  it("finds nodes by id, label or kind", () => {
    expect(names(searchPalette("pay", { atlas: null, nodes })[0])).toEqual(["pay"]);
    expect(names(searchPalette("total", { atlas: null, nodes })[0])).toEqual(["cart-total"]);
    expect(names(searchPalette("button", { atlas: null, nodes })[0])).toEqual(["pay"]);
  });

  it("lists boards in sidebar order for an empty query, and only nodes without an atlas", () => {
    expect(names(searchPalette("", { atlas, nodes })[0])).toEqual([
      "overview-web",
      "web--cart",
      "web--checkout",
      "place-order",
    ]);
    expect(titles(searchPalette("", { atlas: null, nodes }))).toEqual(["Nodes on this board"]);
  });

  it("keeps at most the limit per group and drops empty groups", () => {
    const many = Array.from({ length: 20 }, (_, i) => board(`b${i}`, `Board ${i}`));
    const [boards] = searchPalette("board", { atlas: { ...atlas, boards: many }, nodes: [] });
    expect(boards?.items).toHaveLength(PALETTE_LIMIT);
    expect(searchPalette("zzz", { atlas, nodes })).toEqual([]);
  });

  it("offers to open the board on screen beside it, by its title or the word split", () => {
    const commands = paletteCommands({ boardCount: 4, boardOnScreen: true, twoPanes: true });
    expect(commands.map((c) => c.id)).toEqual(["openBeside"]);
    expect(names(searchPalette("beside", { atlas, nodes, commands })[0])).toEqual(["openBeside"]);
    expect(titles(searchPalette("split", { atlas, nodes, commands }))).toEqual(["Commands"]);
    // Places come first: an empty query still opens the first board on Enter.
    expect(titles(searchPalette("", { atlas, nodes, commands })).at(-1)).toBe("Commands");
  });
});

describe("paletteCommands", () => {
  it("has no command to open beside on a narrow screen, with one board, or with none on screen", () => {
    expect(paletteCommands({ boardCount: 4, boardOnScreen: true, twoPanes: false })).toEqual([]);
    expect(paletteCommands({ boardCount: 1, boardOnScreen: true, twoPanes: true })).toEqual([]);
    expect(paletteCommands({ boardCount: 4, boardOnScreen: false, twoPanes: true })).toEqual([]);
  });
});

describe("text on the boards", () => {
  const withText: AtlasIndex = {
    ...atlas,
    boards: [
      {
        ...board("api--orders", "Orders API", "api"),
        search: [
          { text: "Which endpoints does the orders resource have?" },
          { nodeId: "cancel", text: "Cancel an order\nPOST /orders/{id}/cancel\nrequireAuth" },
          {
            nodeId: "login",
            text: "Sign in\nĐăng nhập thất bại khi mật khẩu sai",
            texts: { vi: "Đăng nhập\nNút Huỷ đơn" },
          },
        ],
      },
      {
        ...board("overview-db", "Tables", "db"),
        search: [
          { nodeId: "orders", text: "orders\ncancel_reason text\nWhy the order was cancelled" },
        ],
      },
      board("web--cart", "My cart"),
    ],
  };
  const content = (groups: PaletteGroup[]) =>
    groups
      .find((g) => g.title === "Text on the boards")
      ?.items.map((i) =>
        i.type === "content" ? i.content : (undefined as unknown as ContentMatch),
      ) ?? [];

  it("finds a text of a board that is not open, leading to its node", () => {
    const found = content(searchPalette("cancel_reason", { atlas: withText, nodes: [] }));
    expect(found).toEqual([
      {
        slug: "overview-db",
        boardTitle: "Tables",
        nodeId: "orders",
        snippet: "cancel_reason text",
        match: [0, 13],
      },
    ]);
    const path = content(searchPalette("/orders/{id}", { atlas: withText, nodes: [] }));
    expect(path.map((m) => [m.slug, m.nodeId, m.snippet])).toEqual([
      ["api--orders", "cancel", "POST /orders/{id}/cancel"],
    ]);
  });

  it("stands after the nodes and before the refs", () => {
    const groups = searchPalette("cart", { atlas: withText, nodes: [] });
    expect(titles(groups)).toEqual(["Boards", "Refs"]);
    const both = searchPalette("ca", {
      atlas: { ...withText, refs: [{ ref: "web:cart", definedIn: [], usedIn: [] }] },
      nodes: [{ nodeId: "cart", kind: "screen", label: "Cart", location: null }],
    });
    expect(titles(both)).toEqual(["Boards", "Nodes on this board", "Text on the boards", "Refs"]);
  });

  it("needs a query of two characters", () => {
    expect(content(searchPalette("c", { atlas: withText, nodes: [] }))).toEqual([]);
    expect(content(searchPalette(" ", { atlas: withText, nodes: [] }))).toEqual([]);
    expect(content(searchPalette("", { atlas: withText, nodes: [] }))).toEqual([]);
  });

  it("counts the folded query: a letter written with its mark apart is one, a lone mark none", () => {
    expect(content(searchPalette("o\u0301", { atlas: withText, nodes: [] }))).toEqual([]);
    expect(content(searchPalette("\u0301\u0300", { atlas: withText, nodes: [] }))).toEqual([]);
    expect(
      content(searchPalette("o\u0301r", { atlas: withText, nodes: [] })).length,
    ).toBeGreaterThan(0);
  });

  it("leads the board's own text to the board, with no node", () => {
    const [match] = content(searchPalette("endpoints", { atlas: withText, nodes: [] }));
    expect(match?.slug).toBe("api--orders");
    expect(match && "nodeId" in match).toBe(false);
  });

  it("searches the translation shown and the source; shows the translation when it matched", () => {
    const vi = (q: string) =>
      content(searchPalette(q, { atlas: withText, nodes: [], contentLang: "vi" }));
    expect(vi("huỷ đơn")[0]?.snippet).toBe("Nút Huỷ đơn");
    expect(vi("sign in")[0]?.snippet).toBe("Sign in");
    // Both texts hold "Đăng nhập": the translation, which the board shows, wins.
    expect(vi("dang nhap")[0]?.snippet).toBe("Đăng nhập");
    const source = content(searchPalette("huy don", { atlas: withText, nodes: [] }));
    expect(source).toEqual([]);
  });

  it("ignores diacritics in every group, and marks the match as written", () => {
    const accented: AtlasIndex = {
      ...withText,
      boards: [...withText.boards, board("web--login", "Đăng nhập")],
    };
    const groups = searchPalette("dang nhap", {
      atlas: accented,
      nodes: [{ nodeId: "n1", kind: "step", label: "Đăng nhập", location: null }],
    });
    expect(names(groups[0])).toEqual(["web--login"]);
    expect(names(groups[1])).toEqual(["n1"]);
    const [match] = content(groups);
    expect(match?.snippet).toBe("Đăng nhập thất bại khi mật khẩu sai");
    expect(match?.snippet.slice(...(match?.match ?? [0, 0]))).toBe("Đăng nhập");
  });

  it("puts a match at the start of a line first, then keeps the board order", () => {
    const found = content(searchPalette("order", { atlas: withText, nodes: [] }));
    // Only the table's line "orders" starts with it; the others hold it in the middle.
    expect(found.map((m) => `${m.slug}#${m.nodeId ?? ""}`)).toEqual([
      "overview-db#orders",
      "api--orders#",
      "api--orders#cancel",
    ]);
    expect(found[0]?.snippet).toBe("orders");
    expect(found[2]?.snippet).toBe("Cancel an order");
  });

  it("keeps at most the limit", () => {
    const many: AtlasIndex = {
      ...atlas,
      boards: [
        {
          ...board("big", "Big"),
          search: Array.from({ length: 20 }, (_, i) => ({ nodeId: `n${i}`, text: `Retry ${i}` })),
        },
      ],
    };
    expect(content(searchPalette("retry", { atlas: many, nodes: [] }))).toHaveLength(PALETTE_LIMIT);
  });

  it("leaves out a node of the board on screen that the nodes group lists", () => {
    const nodesOnScreen = [
      { nodeId: "cancel", kind: "endpoint", label: "Cancel an order", location: null },
    ];
    const groups = searchPalette("cancel", {
      atlas: withText,
      nodes: nodesOnScreen,
      onScreen: { slug: "api--orders" },
    });
    expect(names(groups.find((g) => g.title === "Nodes on this board"))).toEqual(["cancel"]);
    expect(names(groups.find((g) => g.title === "Text on the boards"))).toEqual([
      "overview-db#orders",
    ]);
  });

  it("has no content group for an index without search text", () => {
    const groups = searchPalette("ca", { atlas, nodes: [] });
    expect(titles(groups)).toEqual(["Boards", "Refs"]);
  });

  it("cuts a long line around the match and keeps the mark on it", () => {
    const line = `${"a".repeat(100)} needle ${"b".repeat(100)}`;
    const long: AtlasIndex = {
      ...atlas,
      boards: [{ ...board("long", "Long"), search: [{ nodeId: "n", text: line }] }],
    };
    const [match] = content(searchPalette("needle", { atlas: long, nodes: [] }));
    expect(match?.snippet.startsWith("…")).toBe(true);
    expect(match?.snippet.endsWith("…")).toBe(true);
    expect(match?.snippet.length).toBeLessThanOrEqual(SNIPPET_CHARS + 2);
    expect(match?.snippet.slice(...(match?.match ?? [0, 0]))).toBe("needle");
  });

  it("never cuts a long line through an emoji or a letter written with its marks apart", () => {
    const emoji = `${"😀".repeat(60)} needle ${"😀".repeat(60)}`;
    const marks = `${"ở".normalize("NFD").repeat(60)} needle ${"ở".normalize("NFD").repeat(60)}`;
    for (const line of [emoji, marks]) {
      const long: AtlasIndex = {
        ...atlas,
        boards: [{ ...board("long", "Long"), search: [{ nodeId: "n", text: line }] }],
      };
      const [match] = content(searchPalette("needle", { atlas: long, nodes: [] }));
      const body = match?.snippet.replace(/^…|…$/g, "") ?? "";
      expect(body.charCodeAt(0) >= 0xdc00 && body.charCodeAt(0) <= 0xdfff).toBe(false);
      expect(/^[\u0300-\u036f]/.test(body)).toBe(false);
      const last = body.charCodeAt(body.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
      expect(match?.snippet.slice(...(match?.match ?? [0, 0]))).toBe("needle");
    }
  });
});
