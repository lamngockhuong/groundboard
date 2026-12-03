import { describe, expect, it } from "vitest";
import { BOARD_WORDS, boardWordsFor } from "./board-words.ts";
import { endpointGuardText, retryRowText, rowTagText, triggerRowText } from "./card.ts";
import { messageText } from "./sequence.ts";

const ja = BOARD_WORDS.ja;

/** Sample arguments for the words that take some. */
const SAMPLE_ARGS: Record<string, unknown[]> = {
  guard: [["authGuard"]],
  rowTag: ["writes", "orders"],
  retry: [3, "2s"],
  claimsBackedByCode: [2, 5],
};

/** Every leaf of a set of words: strings as they are, functions called with sample arguments. */
function leaves(words: Record<string, unknown>): string[] {
  return Object.entries(words).flatMap(([key, value]) => {
    if (typeof value === "string") return [value];
    if (typeof value === "function") {
      return [(value as (...a: unknown[]) => string)(...(SAMPLE_ARGS[key] ?? ["9"]))];
    }
    return leaves(value as Record<string, unknown>);
  });
}

describe("boardWordsFor", () => {
  it("gives English without a language, and for one it does not have", () => {
    expect(boardWordsFor()).toBe(BOARD_WORDS.en);
    expect(boardWordsFor("vi")).toBe(BOARD_WORDS.en);
    expect(boardWordsFor("ja")).toBe(ja);
    expect(boardWordsFor("ja-JP")).toBe(ja);
  });

  it("has the same keys in every language", () => {
    const keys = (w: object) => Object.keys(w).sort();
    expect(keys(ja)).toEqual(keys(BOARD_WORDS.en));
    expect(keys(ja.nodeKind)).toEqual(keys(BOARD_WORDS.en.nodeKind));
  });

  it("writes Japanese words in Japanese, leaving no English word of the English set", () => {
    const english = new Set(
      leaves(BOARD_WORDS.en as unknown as Record<string, unknown>).flatMap(
        (t) => t.match(/[A-Za-z]{3,}/g) ?? [],
      ),
    );
    // Kept on purpose: product, format and code words.
    for (const kept of ["Figma", "cron", "ref", "API", "authGuard", "orders"]) english.delete(kept);
    for (const text of leaves(ja as unknown as Record<string, unknown>)) {
      for (const word of text.match(/[A-Za-z]{3,}/g) ?? []) {
        expect(english.has(word), `${word} in ${text}`).toBe(false);
      }
    }
  });
});

describe("layout text in Japanese", () => {
  it("writes the guard line, row tags, triggers, retries and async messages", () => {
    expect(endpointGuardText({ guards: [{ name: "authGuard", sourceIds: [] }] }, ja)).toEqual({
      text: "ガード: authGuard",
      empty: false,
    });
    expect(endpointGuardText({ guards: [] }, ja)?.text).toBe("ガード未検出");
    expect(rowTagText("writes", "db:orders", ja)).toBe("書込 orders");
    expect(triggerRowText({ type: "queue", queue: "receipts" }, ja)).toBe("キュー: receipts");
    expect(triggerRowText({ type: "manual" }, ja)).toBe("手動");
    expect(
      retryRowText({ retry: { attempts: 3, backoff: "exponential" }, timeout: "5m" }, ja),
    ).toBe("リトライ 3 回 (exponential) · タイムアウト 5m");
    expect(messageText(2, { label: "send-receipt", messageType: "async" }, ja)).toBe(
      "2. send-receipt (非同期)",
    );
  });

  it("writes what it always did without words", () => {
    expect(endpointGuardText({ guards: [] })?.text).toBe("no guard found");
    expect(triggerRowText({ type: "cron", schedule: "0 2 * * *" })).toBe("cron 0 2 * * *");
    expect(retryRowText({ retry: { attempts: 3 } })).toBe("retry 3");
    expect(messageText(1, { label: "go", messageType: "async" })).toBe("1. go (async)");
  });
});
