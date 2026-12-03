import { describe, expect, it } from "vitest";
import { sequenceBoard } from "../test/sequence-board.ts";
import type { Board } from "./board.ts";
import {
  buildTranslation,
  lintTranslationText,
  parseTranslation,
  resolveTranslation,
  sourceHash,
  type Translation,
  translatableTexts,
  translationJsonSchema,
} from "./translation.ts";
import { lintUnknownFields } from "./unknown-fields.ts";
import { parseBoard } from "./validate.ts";

const code = (id: string, line: number, quote: string) => ({
  id,
  path: "server/auth.ts",
  line,
  quote,
});

function flowBoard(extra: Record<string, unknown> = {}): Board {
  const parsed = parseBoard({
    schemaVersion: 1,
    title: "Đăng nhập",
    question: "Đăng nhập lần đầu làm gì?",
    lang: "vi",
    groups: [{ id: "g-login", label: "Đăng nhập" }],
    nodes: [
      {
        id: "verify",
        kind: "step",
        label: "Xác minh danh tính",
        detail: "Gọi `verifyIdentity`",
        groupId: "g-login",
        sourceIds: ["s1"],
      },
      {
        id: "users",
        kind: "table",
        label: "users",
        ref: "db:users",
        columns: [
          { name: "email", type: "text", note: "Địa chỉ đăng nhập" },
          { name: "id", type: "uuid", pk: true },
        ],
        sourceIds: ["s2"],
      },
      { id: "q1", kind: "question", label: "Ai duyệt?" },
    ],
    edges: [
      {
        id: "e1",
        from: "verify",
        to: "users",
        kind: "writes",
        label: "ghi",
        detail: "Trả 409 khi trùng",
        sourceIds: ["s1"],
      },
    ],
    sources: [code("s1", 3, "verifyIdentity("), code("s2", 1, "create table users")],
    ...extra,
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
  return parsed.value;
}

async function translationFor(
  board: Board,
  lang: string,
  texts: Record<string, string>,
): Promise<Translation> {
  const entries = new Map<string, { text: string; from: string }>();
  for (const item of translatableTexts(board)) {
    const text = texts[item.key];
    if (text !== undefined) entries.set(item.key, { text, from: await sourceHash(item.text) });
  }
  return buildTranslation(board, lang, entries);
}

describe("board lang", () => {
  it("is optional, and a bad code is refused", () => {
    expect(flowBoard().lang).toBe("vi");
    expect(flowBoard({ lang: undefined }).lang).toBeUndefined();
    expect(flowBoard({ lang: "pt-BR" }).lang).toBe("pt-BR");
    for (const lang of ["VI", "vietnamese", "ja_JP", ""]) {
      const parsed = parseBoard({ ...flowBoard(), lang });
      expect(parsed.ok, lang).toBe(false);
    }
  });

  it("is a known field, so it gives no unknown-field warning", () => {
    expect(lintUnknownFields({ ...flowBoard(), lang: "vi" })).toEqual([]);
  });
});

describe("translatableTexts", () => {
  it("lists the reader's text in board order, and nothing from the code", () => {
    const keys = translatableTexts(flowBoard()).map((t) => t.key);
    expect(keys).toEqual([
      "board.title",
      "board.question",
      "groups.g-login.label",
      "nodes.verify.label",
      "nodes.verify.detail",
      "nodes.users.label",
      "nodes.users.columns.email.note",
      "nodes.q1.label",
      "edges.e1.label",
      "edges.e1.detail",
    ]);
  });

  it("leaves out the texts of an item a translation file cannot key, so none stays missing", async () => {
    const parsed = parseBoard(
      JSON.parse(JSON.stringify(flowBoard()).replaceAll('"verify"', '"__proto__"')),
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const texts = translatableTexts(parsed.value);
    expect(texts.some((t) => t.key.includes("__proto__"))).toBe(false);
    const entries = new Map<string, { text: string; from: string }>();
    for (const t of texts)
      entries.set(t.key, { text: `訳 ${t.text}`, from: await sourceHash(t.text) });
    const written = JSON.parse(JSON.stringify(buildTranslation(parsed.value, "ja", entries)));
    const read = parseTranslation(written);
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    const { coverage } = await resolveTranslation(parsed.value, read.value);
    expect(coverage.missing).toBe(0);
    expect(coverage.fresh).toBe(coverage.total);
  });

  it("lists participants, messages, fragment labels and operand guards of a sequence", () => {
    const raw = sequenceBoard();
    (raw.fragments[0] as Record<string, unknown>).label = "payment";
    const parsed = parseBoard(raw);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const keys = translatableTexts(parsed.value).map((t) => t.key);
    expect(keys).toContain("nodes.bank.label");
    expect(keys).toContain("edges.m2.label");
    expect(keys).toContain("fragments.pay.label");
    expect(keys).toContain("operands.ok.guard");
    expect(keys).toContain("operands.each.guard");
  });
});

describe("sourceHash", () => {
  it("is the first 12 hex characters of the SHA-256 of the text", async () => {
    // printf '%s' 'abc' | sha256sum
    expect(await sourceHash("abc")).toBe("ba7816bf8f01");
    expect(await sourceHash("Xác minh")).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("parseTranslation", () => {
  const from = "0123456789ab";

  it("accepts a translation of the reader's text", () => {
    const parsed = parseTranslation({
      schemaVersion: 1,
      lang: "ja",
      board: { title: { text: "ログイン", from } },
      nodes: { users: { columns: { email: { note: { text: "ログイン用アドレス", from } } } } },
      operands: { ok: { guard: { text: "承認済み", from } } },
    });
    expect(parsed.ok).toBe(true);
  });

  it("refuses a translation of a quote, a path, a method or a ref", () => {
    for (const field of ["quote", "path", "method", "ref"]) {
      const parsed = parseTranslation({
        schemaVersion: 1,
        lang: "ja",
        nodes: { verify: { [field]: { text: "x", from } } },
      });
      expect(parsed.ok, field).toBe(false);
    }
    expect(parseTranslation({ schemaVersion: 1, lang: "ja", sources: {} }).ok).toBe(false);
  });

  it("refuses a bad hash, an empty text and a bad language", () => {
    const bad = (entry: unknown, lang = "ja") =>
      parseTranslation({ schemaVersion: 1, lang, board: { title: entry } }).ok;
    expect(bad({ text: "x", from: "abc" })).toBe(false);
    expect(bad({ text: "", from })).toBe(false);
    expect(bad({ text: "x", from }, "Japanese")).toBe(false);
  });
});

describe("resolveTranslation", () => {
  it("replaces current translations, keeps the source for missing ones", async () => {
    const board = flowBoard();
    const translation = await translationFor(board, "ja", {
      "board.title": "ログイン",
      "nodes.verify.label": "本人確認",
      "nodes.users.columns.email.note": "ログイン用アドレス",
      "edges.e1.detail": "重複時は 409 を返す",
    });
    const resolved = await resolveTranslation(board, translation);
    expect(resolved.board.title).toBe("ログイン");
    expect(resolved.board.nodes[0]?.label).toBe("本人確認");
    expect(resolved.board.nodes[1]?.columns?.[0]?.note).toBe("ログイン用アドレス");
    expect(resolved.board.edges[0]?.detail).toBe("重複時は 409 を返す");
    expect(resolved.board.edges[0]?.label).toBe("ghi");
    expect(resolved.coverage).toEqual({ total: 10, fresh: 4, stale: 0, missing: 6 });
    expect(resolved.states["nodes.verify.label"]).toBe("fresh");
    expect(resolved.states["nodes.q1.label"]).toBe("missing");
    // The source board is left as it was.
    expect(board.title).toBe("Đăng nhập");
    // A translated board is still a board.
    expect(parseBoard(resolved.board).ok).toBe(true);
  });

  it("makes exactly one key stale when one character of its source changes", async () => {
    const board = flowBoard();
    const all = Object.fromEntries(translatableTexts(board).map((t) => [t.key, `ja:${t.text}`]));
    const translation = await translationFor(board, "ja", all);
    const changed = structuredClone(board);
    (changed.nodes[0] as { label: string }).label = "Xác minh danh tính!";
    const resolved = await resolveTranslation(changed, translation);
    expect(resolved.staleKeys).toEqual(["nodes.verify.label"]);
    expect(resolved.board.nodes[0]?.label).toBe("Xác minh danh tính!");
    expect(resolved.texts["nodes.verify.label"]).toBeUndefined();
    expect(resolved.coverage).toEqual({ total: 10, fresh: 9, stale: 1, missing: 0 });
  });

  it("counts a translation equal to its source as current", async () => {
    const board = flowBoard();
    const translation = await translationFor(board, "ja", { "nodes.users.label": "users" });
    const resolved = await resolveTranslation(board, translation);
    expect(resolved.states["nodes.users.label"]).toBe("fresh");
  });

  it("lists keys that are no longer on the board", async () => {
    const board = flowBoard();
    const translation = await translationFor(board, "ja", { "nodes.q1.label": "誰が承認?" });
    const without = structuredClone(board);
    without.nodes = without.nodes.filter((n) => n.id !== "q1");
    const resolved = await resolveTranslation(without, translation);
    expect(resolved.orphans).toEqual(["nodes.q1.label"]);
  });

  it("refuses a translation longer than the field it translates may be", async () => {
    const board = flowBoard();
    const translation = await translationFor(board, "ja", { "board.title": "長".repeat(300) });
    (translation.board as { title: { text: string } }).title.text = "長".repeat(301);
    expect(parseTranslation(translation).ok).toBe(false);
  });

  it("resolves two languages of one board independently", async () => {
    const board = flowBoard();
    const ja = await translationFor(board, "ja", { "board.title": "ログイン" });
    const en = await translationFor(board, "en", {
      "board.title": "Sign in",
      "nodes.q1.label": "Who approves?",
    });
    const [rja, ren] = await Promise.all([
      resolveTranslation(board, ja),
      resolveTranslation(board, en),
    ]);
    expect(rja.board.title).toBe("ログイン");
    expect(ren.board.title).toBe("Sign in");
    expect(rja.coverage.fresh).toBe(1);
    expect(ren.coverage.fresh).toBe(2);
    expect(rja.board.nodes[2]?.label).toBe("Ai duyệt?");
  });

  it("translates participants, messages and operand guards of a sequence", async () => {
    const parsed = parseBoard(sequenceBoard());
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const board = parsed.value;
    const translation = await translationFor(board, "ja", {
      "nodes.bank.label": "決済ゲートウェイ",
      "edges.m7.label": "402 拒否",
      "operands.each.guard": "カートの各行",
    });
    const resolved = await resolveTranslation(board, translation);
    expect(resolved.board.nodes.find((n) => n.id === "bank")?.label).toBe("決済ゲートウェイ");
    expect(resolved.board.edges.find((e) => e.id === "m7")?.label).toBe("402 拒否");
    expect(resolved.board.fragments?.[1]?.operands[0]?.guard).toBe("カートの各行");
    expect(parseBoard(resolved.board).ok).toBe(true);
  });
});

describe("buildTranslation", () => {
  it("orders keys as the board does, whatever order the entries came in", async () => {
    const board = flowBoard();
    const a = await translationFor(board, "ja", { "edges.e1.label": "書く", "board.title": "T" });
    const entries = new Map(
      [
        ["board.title", a.board?.title],
        ["edges.e1.label", a.edges?.e1?.label],
      ].reverse() as Array<[string, { text: string; from: string }]>,
    );
    const b = buildTranslation(board, "ja", entries);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});

describe("lintTranslationText", () => {
  it("warns about an email in a translation, naming its key", async () => {
    const board = flowBoard();
    const translation = await translationFor(board, "ja", {
      "nodes.verify.detail": "taro@example.co.jp に送る",
    });
    expect(lintTranslationText(translation)).toEqual([
      "nodes.verify.detail looks like it contains an email address; translations are committed, so replace real data with a placeholder",
    ]);
  });
});

describe("translationJsonSchema", () => {
  it("describes a strict object with the translated sections", () => {
    const schema = translationJsonSchema() as {
      properties: Record<string, unknown>;
      additionalProperties: unknown;
    };
    expect(Object.keys(schema.properties)).toEqual([
      "schemaVersion",
      "lang",
      "board",
      "groups",
      "nodes",
      "edges",
      "fragments",
      "operands",
    ]);
    expect(schema.additionalProperties).toBe(false);
  });
});
