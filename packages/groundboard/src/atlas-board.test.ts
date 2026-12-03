import path from "node:path";
import { describe, expect, test } from "vitest";
import { renderAtlasBoard } from "./atlas-board.ts";

const fixtures = path.resolve(import.meta.dirname, "../../../examples/fixtures");
const atlasDir = path.join(fixtures, ".groundboard");

describe("renderAtlasBoard", () => {
  test("reads the translations of the languages its caller listed, or lists them itself", async () => {
    const options = { references: false } as const;
    const listed = await renderAtlasBoard(atlasDir, fixtures, "web--checkout", options);
    const given = await renderAtlasBoard(atlasDir, fixtures, "web--checkout", {
      ...options,
      translationLangs: ["ja"],
    });
    const none = await renderAtlasBoard(atlasDir, fixtures, "web--checkout", {
      ...options,
      translationLangs: [],
    });
    if (listed.status !== 200 || given.status !== 200 || none.status !== 200) {
      throw new Error("the board did not render");
    }
    expect(Object.keys(listed.translationFiles ?? {})).toEqual(["ja"]);
    expect(given.body.translations).toEqual(listed.body.translations);
    expect(none.translationFiles).toBeUndefined();
    expect(none.body.translations).toBeUndefined();
  }, 60_000);
});
