// Searching the text of every board from the built viewer: "Search everything" opens the palette
// with what the sidebar filter holds, Ctrl K opens it empty, and Enter on a text found on a board
// that is not open opens that board with its node selected. On a served atlas and on an exported
// page. Needs `pnpm -r build` and `pnpm exec playwright install --only-shell chromium` first.
import { existsSync, realpathSync, rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { exportAtlas } from "../src/commands/export.ts";
import { createApp } from "../src/server/app.ts";

const packageDir = path.resolve(import.meta.dirname, "..");
const webRoot = path.join(packageDir, "dist", "web");
const fixtures = realpathSync(path.resolve(packageDir, "../../examples/fixtures"));
const atlasDir = path.join(fixtures, ".groundboard");
/** A column name found only on the database and products boards, neither of which is open. */
const QUERY = "archived_at";

async function listen(fetch: (request: Request) => Response | Promise<Response>) {
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

let browser: Browser;
beforeAll(async () => {
  if (!existsSync(path.join(webRoot, "index.html"))) {
    throw new Error(`${webRoot} is missing; run "pnpm -r build" first`);
  }
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});

async function waitForBoard(page: Page): Promise<void> {
  await page.getByText("Loading the board").waitFor({ state: "hidden", timeout: 30_000 });
  await page.locator(".canvas .main-menu-trigger").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(600);
}

const paletteInput = (page: Page) => page.locator("dialog.palette input[role=combobox]");

/** `home` is the address of the atlas home. */
async function exercise(page: Page, home: string): Promise<void> {
  await page.goto(home);
  await page.locator(".atlas-home").waitFor({ timeout: 30_000 });

  // Ctrl K opens an empty palette.
  await page.keyboard.press("Control+k");
  await expect.poll(() => paletteInput(page).inputValue()).toBe("");
  await page.keyboard.press("Escape");
  await paletteInput(page).waitFor({ state: "detached" });

  // "Search everything" takes the filter's text along, selected, with its results shown.
  const filter = page.locator(".sidebar").getByPlaceholder("Filter boards");
  await filter.fill(QUERY);
  await page.locator(".sidebar .palette-button").click();
  await expect.poll(() => paletteInput(page).inputValue()).toBe(QUERY);
  const group = page.locator("dialog.palette [role=group]", { hasText: "Text on the boards" });
  await group.locator("[role=option]").first().waitFor({ timeout: 10_000 });
  expect(await group.locator("mark").first().textContent()).toBe(QUERY);
  // The text is selected: what is typed replaces it.
  await expect
    .poll(() =>
      // The package has no DOM types: an input's selection, as plain numbers.
      paletteInput(page).evaluate((el) => {
        const input = el as unknown as {
          selectionStart: number | null;
          selectionEnd: number | null;
        };
        return [input.selectionStart, input.selectionEnd];
      }),
    )
    .toEqual([0, QUERY.length]);

  // Enter opens the board of the first result and selects its node.
  const meta = await group.locator("[role=option] .palette-meta").first().textContent();
  const nodeId = await group.locator("[role=option] .palette-meta code").first().textContent();
  expect(nodeId).toBeTruthy();
  // The first option of the content group: move to it from the top of the list.
  const options = page.locator("dialog.palette [role=option]");
  const firstContent = await options.evaluateAll((els) =>
    els.findIndex((el) => el.closest("[role=group]")?.textContent?.includes("Text on the boards")),
  );
  for (let i = 0; i < firstContent; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForURL(new RegExp(`#/board/[^?]+\\?node=${nodeId}$`), { timeout: 15_000 });
  await waitForBoard(page);
  expect(await page.locator(".board-title-text").textContent()).toBe(meta?.split(" · ")[0]);
  await page
    .locator(".node-sources .node-id")
    .getByText(nodeId as string, { exact: true })
    .first()
    .waitFor({ timeout: 15_000 });
  // The filter keeps its text once the palette has closed.
  expect(await filter.inputValue()).toBe(QUERY);
}

describe("content search", () => {
  test("on a served atlas", async () => {
    const built = createApp({
      host: "127.0.0.1",
      webRoot,
      atlas: { dir: atlasDir, root: fixtures },
    });
    const running = await listen(built.app.fetch);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();
      await page.addInitScript(() => localStorage.setItem("groundboard.locale", "en"));
      await exercise(page, `${running.origin}/#/`);
    } finally {
      await context.close();
      await running.close();
      await built.close();
    }
  });

  test("on an exported page", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "gb-content-export-"));
    try {
      await exportAtlas({ dir: atlasDir, root: fixtures, out, webRoot }, () => undefined);
      const site = await listen(
        new Hono().use("/*", serveStatic({ root: path.relative(process.cwd(), out) })).fetch,
      );
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      try {
        const page = await context.newPage();
        await page.addInitScript(() => localStorage.setItem("groundboard.locale", "en"));
        await exercise(page, `${site.origin}/index.html#/`);
      } finally {
        await context.close();
        await site.close();
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
