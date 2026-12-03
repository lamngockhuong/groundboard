import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { buildAtlasZip } from "./atlas-zip.ts";
import type { RenderFn } from "./mcp/tools.ts";
import { renderBoard } from "./pipeline.ts";

const fixtures = path.resolve(import.meta.dirname, "../../../examples/fixtures");
const atlasDir = path.join(fixtures, ".groundboard");

describe("buildAtlasZip", () => {
  test("packs the translation files as written and renders scenes without drawing them", async () => {
    const asked: string[] = [];
    const render: RenderFn = (input, options) => {
      if (options?.translations !== undefined) asked.push(JSON.stringify(input).slice(0, 40));
      return renderBoard(input, options);
    };
    const files = unzipSync(await buildAtlasZip(atlasDir, fixtures, { scenes: true, render }));
    expect(strFromU8(files[".groundboard/web--checkout.ja.json"] as Uint8Array)).toContain(
      '"lang": "ja"',
    );
    expect(Object.keys(files)).toContain(".groundboard/web--checkout.excalidraw");
    expect(asked).toEqual([]);
  }, 120_000);
});
