import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { assembleSite, EXPECTED } from "./assemble-site.mjs";

const script = path.join(import.meta.dirname, "assemble-site.mjs");
let root;
let site;
let editor;
let out;

function write(file, content = "<!doctype html>") {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "assemble-site-"));
  site = path.join(root, "site");
  editor = path.join(root, "editor-build");
  out = path.join(root, "out");
  for (const page of ["index.html", "vi/index.html", "ja/index.html", "404.html"]) {
    write(path.join(site, page));
  }
  write(path.join(site, "_astro", "page.js"), "export {};");
  write(path.join(editor, "index.html"), "editor");
  write(path.join(editor, "assets", "app.js"), "export {};");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("assemble-site", () => {
  test("puts the site at the root and the editor under editor/, emptying the output first", () => {
    write(path.join(out, "stale.html"), "left from an earlier run");
    const pages = assembleSite({ site, editor, out });
    expect(pages).toEqual(EXPECTED);
    expect(readFileSync(path.join(out, "editor", "index.html"), "utf8")).toBe("editor");
    expect(existsSync(path.join(out, "editor", "assets", "app.js"))).toBe(true);
    expect(existsSync(path.join(out, "_astro", "page.js"))).toBe(true);
    expect(existsSync(path.join(out, "stale.html"))).toBe(false);
  });

  test("stops when the site has not been built", () => {
    rmSync(path.join(site, "index.html"));
    expect(() => assembleSite({ site, editor, out })).toThrow(/apps\/site build/);
    expect(existsSync(out)).toBe(false);
  });

  test("stops when the editor has not been built", () => {
    rmSync(path.join(editor, "index.html"));
    expect(() => assembleSite({ site, editor, out })).toThrow(/build:hosted/);
  });

  test("stops when the site has an editor/ of its own", () => {
    write(path.join(site, "editor", "index.html"));
    expect(() => assembleSite({ site, editor, out })).toThrow(/own editor/);
  });

  test("as a command, lists the pages and fails on a missing one", () => {
    const ok = spawnSync(
      process.execPath,
      [script, "--site", site, "--editor", editor, "--out", out],
      { encoding: "utf8" },
    );
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain("editor/index.html");

    rmSync(path.join(site, "ja"), { recursive: true });
    const partial = spawnSync(
      process.execPath,
      [script, "--site", site, "--editor", editor, "--out", out],
      { encoding: "utf8" },
    );
    expect(partial.status).toBe(1);
    expect(partial.stderr).toContain("Missing: ja/index.html");
  });
});
