import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { run } from "./index.ts";
import type { CliIO } from "./io.ts";

// A board titled "explodes" makes validation throw a plain Error, as a file system failure
// while checking its sources would; every other board is validated for real.
vi.mock("../pipeline.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../pipeline.ts")>();
  return {
    ...actual,
    validateBoard: async (input: unknown, options?: Parameters<typeof actual.validateBoard>[1]) => {
      if ((input as { title?: string }).title === "explodes") {
        throw new Error("EACCES: permission denied, open 'src/secret.ts'");
      }
      return actual.validateBoard(input, options);
    },
  };
});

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
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "groundboard-validate-errors-")));
  cpSync(path.join(repoRoot, "examples", "checkout-flow.board.json"), path.join(dir, "ok.json"));
  const board = JSON.parse(readFileSync(path.join(dir, "ok.json"), "utf8"));
  writeFileSync(path.join(dir, "explodes.json"), JSON.stringify({ ...board, title: "explodes" }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("groundboard validate when checking one file fails unexpectedly", () => {
  test("reports that file, counts it as I/O, and still checks the next", async () => {
    const io = capture(dir);
    const code = await run(["validate", "explodes.json", "ok.json"], io);
    expect(code).toBe(1);
    expect(io.err).toContain("explodes.json: EACCES: permission denied");
    expect(io.out).toContain("ok.json: valid");
  });

  test("lists it in --json with its message", async () => {
    const io = capture(dir);
    const code = await run(["validate", "--json", "explodes.json", "ok.json"], io);
    expect(code).toBe(1);
    const reports = JSON.parse(io.out) as Array<{ file: string; ok: boolean; issues: unknown[] }>;
    expect(reports.map((r) => [r.file, r.ok])).toEqual([
      ["explodes.json", false],
      ["ok.json", true],
    ]);
    expect(reports[0]?.issues).toEqual([
      { path: "", message: "EACCES: permission denied, open 'src/secret.ts'" },
    ]);
  });
});
