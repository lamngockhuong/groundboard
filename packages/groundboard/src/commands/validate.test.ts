import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { run } from "./index.ts";
import type { CliIO } from "./io.ts";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
let dir: string;

function capture(cwd: string): CliIO & { out: string; err: string } {
  const io = {
    out: "",
    err: "",
    cwd,
    readStdin: async () => "",
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

beforeAll(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "groundboard-validate-")));
  for (const name of ["checkout-flow", "order-state-machine"]) {
    cpSync(path.join(repoRoot, "examples", `${name}.board.json`), path.join(dir, `${name}.json`));
  }
  const bad = JSON.parse(readFileSync(path.join(dir, "checkout-flow.json"), "utf8"));
  bad.nodes = "not a list";
  writeFileSync(path.join(dir, "bad.json"), JSON.stringify(bad));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("groundboard validate with several files", () => {
  test("checks each and exits 0 when all are valid", async () => {
    const io = capture(dir);
    expect(await run(["validate", "checkout-flow.json", "order-state-machine.json"], io)).toBe(0);
    expect(io.out).toBe("checkout-flow.json: valid\norder-state-machine.json: valid\n");
    expect(io.err).toMatch(/^warning: checkout-flow\.json: sources not checked/m);
  });

  test("still reports the valid file when another one is invalid, and exits 3", async () => {
    const io = capture(dir);
    expect(await run(["validate", "bad.json", "checkout-flow.json"], io)).toBe(3);
    expect(io.out).toBe("checkout-flow.json: valid\n");
    expect(io.err).toContain("bad.json: 1 issue(s)");
  });

  test("a file that cannot be read exits 1 after checking the others", async () => {
    const io = capture(dir);
    expect(await run(["validate", "checkout-flow.json", "missing.json"], io)).toBe(1);
    expect(io.out).toBe("checkout-flow.json: valid\n");
    expect(io.err).toMatch(/missing\.json: cannot read/);
  });

  test("an invalid file outranks one that cannot be read", async () => {
    const io = capture(dir);
    expect(await run(["validate", "missing.json", "bad.json"], io)).toBe(3);
  });

  test("refuses stdin among other files", async () => {
    const io = capture(dir);
    expect(await run(["validate", "-", "checkout-flow.json"], io)).toBe(2);
    expect(io.err).toMatch(/stdin/);
  });

  test("--json prints one object per file", async () => {
    const io = capture(dir);
    expect(await run(["validate", "checkout-flow.json", "bad.json", "--json"], io)).toBe(3);
    const reports = JSON.parse(io.out);
    expect(reports).toHaveLength(2);
    expect(reports[0]).toMatchObject({ file: "checkout-flow.json", ok: true, issues: [] });
    expect(reports[1]).toMatchObject({ file: "bad.json", ok: false });
    expect(Object.keys(reports[0]).sort()).toEqual(
      ["file", "issues", "ok", "sourcesChecked", "warnings"].sort(),
    );
  });

  test("--json with one file keeps its single object", async () => {
    const io = capture(dir);
    expect(await run(["validate", "checkout-flow.json", "--json"], io)).toBe(0);
    const report = JSON.parse(io.out);
    expect(Array.isArray(report)).toBe(false);
    expect(Object.keys(report).sort()).toEqual(["issues", "ok", "sourcesChecked", "warnings"]);
  });
});
