import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { LIMITS } from "@groundboard/schema";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { listTranslationFiles, readTranslationFile, TRANSLATION_FILE } from "./translation-file.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "translations-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const file = (lang: string) => ({
  schemaVersion: 1,
  lang,
  board: { title: { text: "注文", from: "0123456789ab" } },
});
const write = (name: string, content: unknown) =>
  writeFileSync(
    path.join(dir, name),
    typeof content === "string" ? content : JSON.stringify(content),
  );

describe("TRANSLATION_FILE", () => {
  test("matches a slug and a language code, nothing else", () => {
    expect(TRANSLATION_FILE.exec("api--orders.ja.json")?.slice(1)).toEqual(["api--orders", "ja"]);
    expect(TRANSLATION_FILE.exec("web--cart.pt-BR.json")?.slice(1)).toEqual(["web--cart", "pt-BR"]);
    for (const name of [
      "orders.board.json",
      "orders.overlay.json",
      "orders.JA.json",
      "orders.ja-br.json",
      ".ja.json",
      "a.b.ja.json",
    ]) {
      expect(TRANSLATION_FILE.test(name), name).toBe(false);
    }
  });
});

describe("readTranslationFile", () => {
  test("reads a valid file and keeps its text as written", async () => {
    const text = `${JSON.stringify(file("ja"), null, 2)}\n`;
    write("orders.ja.json", text);
    const read = await readTranslationFile(dir, "orders", "ja");
    expect(read.status).toBe("ok");
    if (read.status === "ok") {
      expect(read.text).toBe(text);
      expect(read.translation.board?.title?.text).toBe("注文");
    }
  });

  test("a missing file is none", async () => {
    expect(await readTranslationFile(dir, "orders", "ja")).toEqual({ status: "none" });
  });

  test("refuses a symlink, a file too large, bad JSON, a bad shape, and a language unlike its name", async () => {
    write("real.json", file("ja"));
    symlinkSync(path.join(dir, "real.json"), path.join(dir, "linked.ja.json"));
    write("big.ja.json", " ".repeat(LIMITS.translationBytes + 1));
    write("broken.ja.json", "{ secret-token-value");
    write("shape.ja.json", { schemaVersion: 1, lang: "ja", nodes: { a: { label: "x" } } });
    write("other.ja.json", file("en"));
    const warnings: string[] = [];
    for (const slug of ["linked", "big", "broken", "shape", "other"]) {
      const read = await readTranslationFile(dir, slug, "ja");
      expect(read.status, slug).toBe("invalid");
      if (read.status === "invalid") warnings.push(read.warning);
    }
    expect(warnings[0]).toBe("linked.ja.json ignored: the file is a symlink");
    expect(warnings[1]).toMatch(/^big\.ja\.json ignored: the file is larger than 2 MB$/);
    expect(warnings[2]).toBe("broken.ja.json ignored: not valid JSON");
    expect(warnings[3]).toMatch(/^shape\.ja\.json ignored: nodes\.a\.label/);
    expect(warnings[4]).toBe(
      'other.ja.json ignored: its "lang" is "en", not "ja" as its name says',
    );
    // No warning quotes the file.
    expect(warnings.join("\n")).not.toContain("secret");
  });
});

describe("listTranslationFiles", () => {
  test("lists languages by slug, sorted, skipping symlinks, directories and other names", async () => {
    write("orders.ja.json", file("ja"));
    write("orders.en.json", file("en"));
    write("cart.vi.json", file("vi"));
    write("orders.board.json", "{}");
    write("orders.overlay.json", "{}");
    mkdirSync(path.join(dir, "dir.ja.json"));
    symlinkSync(path.join(dir, "cart.vi.json"), path.join(dir, "linked.vi.json"));
    expect([...(await listTranslationFiles(dir))]).toEqual([
      ["cart", ["vi"]],
      ["orders", ["en", "ja"]],
    ]);
  });
});
