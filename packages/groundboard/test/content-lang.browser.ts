// Reading a board in a translation in the built viewer: the translated text drawn in the
// original's boxes, the view kept when the language changes, a text whose translation is out of
// date shown in the original, edit mode on the original text, and the same on an exported page
// and in the hosted editor's sample atlas.
// Needs `pnpm -r build` and `pnpm exec playwright install --only-shell chromium` first.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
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
const webDir = path.resolve(packageDir, "../../apps/web");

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

async function settled(page: Page): Promise<void> {
  await page.getByText("Loading the board").waitFor({ state: "hidden", timeout: 30_000 });
  await page.locator(".canvas .main-menu-trigger").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(700);
}

interface CanvasView {
  scrollX: number;
  scrollY: number;
  zoom: number;
  texts: string[];
  /** The Pay button's action, as the source panel and tooltip read it, and its state. */
  payAction: { action?: string; state?: string } | undefined;
  /** Every shape that is not text, with where it stands: a translation moves none of them. */
  shapes: string[];
}

/** Excalidraw's view and the elements on its canvas, read from its own state. */
function canvasView(page: Page): Promise<CanvasView | null> {
  return page
    .locator(".excalidraw")
    .first()
    .evaluate((el) => {
      const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
      // biome-ignore lint/suspicious/noExplicitAny: React's fiber is untyped.
      let fiber: any = key ? (el as any)[key] : null;
      while (fiber) {
        const app = fiber.stateNode;
        if (app?.state && "zoom" in app.state && app.scene?.getNonDeletedElements) {
          // biome-ignore lint/suspicious/noExplicitAny: Excalidraw's elements, read as data.
          const elements: any[] = app.scene.getNonDeletedElements();
          return {
            scrollX: Math.round(app.state.scrollX),
            scrollY: Math.round(app.state.scrollY),
            zoom: Math.round(app.state.zoom.value * 1000) / 1000,
            texts: elements.filter((e) => e.type === "text").map((e) => String(e.originalText)),
            payAction: elements
              .map((e) => e.customData?.groundboard)
              .filter((g) => g?.nodeId === "pay" && typeof g.action === "string")
              .map((g) => ({ action: g.action, state: g.translation?.action }))[0],
            shapes: elements
              .filter((e) => e.type !== "text")
              .map((e) => `${e.id} ${Math.round(e.x)},${Math.round(e.y)} ${e.width}x${e.height}`),
          };
        }
        fiber = fiber.return;
      }
      return null;
    });
}

async function moveCanvas(page: Page): Promise<void> {
  const box = await page.locator(".canvas").first().boundingBox();
  if (!box) throw new Error("no canvas");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  await page.mouse.wheel(120, 80);
  await page.waitForTimeout(400);
}

const picker = (page: Page) => page.getByLabel("Language of the boards");
const title = (page: Page) => page.locator(".board-title-text").first().textContent();

async function readsInJapanese(page: Page): Promise<void> {
  await settled(page);
  await picker(page).waitFor();
  const english = await canvasView(page);
  expect(english?.texts).toContain("Pay");
  expect(await title(page)).toBe("Checkout screen");

  await moveCanvas(page);
  const moved = await canvasView(page);
  await picker(page).selectOption("ja");
  await page.locator(".content-lang-note").waitFor();
  await page.waitForTimeout(400);
  const japanese = await canvasView(page);
  expect(japanese?.texts).toContain("支払う");
  expect(japanese?.texts).not.toContain("Pay");
  // Its translation is out of date: the original text stands in for it.
  expect(japanese?.payAction).toEqual({
    action: "Places the order, then opens the product list",
    state: "stale",
  });
  expect(await title(page)).toBe("購入手続き画面");
  expect(await page.locator(".content-lang-note").textContent()).toMatch(
    /The original text is what counts/,
  );
  // The same boxes, at the same place, and the view where the reader left it.
  // A link's underline follows its text, and the legend fits its words in the reader's
  // language; every other shape stays where the original's layout put it.
  const followsText = (shape: string) => /^(?:\S+\/underline|legend) /.test(shape);
  const before = new Set(moved?.shapes);
  expect(japanese?.shapes.filter((shape) => !followsText(shape) && !before.has(shape))).toEqual([]);
  expect([japanese?.scrollX, japanese?.scrollY, japanese?.zoom]).toEqual([
    moved?.scrollX,
    moved?.scrollY,
    moved?.zoom,
  ]);
  expect(await picker(page).locator('option[value="ja"]').getAttribute("lang")).toBe("ja");
}

describe("reading a board in a translation", () => {
  test("on a served atlas, and in edit mode", async () => {
    // A copy of the sample atlas in which one board has no Japanese translation, whichever
    // boards the samples translate.
    const project = realpathSync(mkdtempSync(path.join(tmpdir(), "gb-content-lang-served-")));
    cpSync(fixtures, project, { recursive: true });
    rmSync(path.join(project, ".groundboard", "order-lifecycle.ja.json"), { force: true });
    const built = createApp({
      host: "127.0.0.1",
      webRoot,
      atlas: { dir: path.join(project, ".groundboard"), root: project },
    });
    const running = await listen(built.app.fetch);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();
      await page.addInitScript(() => localStorage.setItem("groundboard.locale", "en"));
      await page.goto(`${running.origin}/#/board/web--checkout`);
      await readsInJapanese(page);

      // Editing works on the original text; the language cannot change meanwhile.
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await page.getByRole("button", { name: "Done" }).waitFor();
      await page.waitForTimeout(400);
      expect((await canvasView(page))?.texts).toContain("Pay");
      expect(await picker(page).isDisabled()).toBe(true);
      expect(await page.locator(".content-lang-note").textContent()).toMatch(
        /Editing shows the original text/,
      );
      await page.getByRole("button", { name: "Done" }).click();
      await page.getByRole("button", { name: "Edit", exact: true }).waitFor();
      await page.waitForTimeout(400);
      expect((await canvasView(page))?.texts).toContain("支払う");
      expect(await picker(page).isDisabled()).toBe(false);

      // The choice is the reader's, apart from the interface language, and stays on reload.
      await page.reload();
      await settled(page);
      expect(await picker(page).inputValue()).toBe("ja");
      expect(await page.locator("html").getAttribute("lang")).toBe("en");
      // A board with no Japanese translation says so and stays in the original.
      await page.goto(`${running.origin}/#/board/order-lifecycle`);
      await settled(page);
      expect(await page.locator(".content-lang-note").textContent()).toMatch(
        /no 日本語 translation yet/,
      );
    } finally {
      await context.close();
      await running.close();
      await built.close();
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("on an exported page", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "gb-content-lang-export-"));
    try {
      await exportAtlas({ dir: atlasDir, root: fixtures, out, webRoot }, () => undefined);
      const site = await listen(
        new Hono().use("/*", serveStatic({ root: path.relative(process.cwd(), out) })).fetch,
      );
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      try {
        const page = await context.newPage();
        await page.addInitScript(() => localStorage.setItem("groundboard.locale", "en"));
        await page.goto(`${site.origin}/index.html#/board/web--checkout`);
        await readsInJapanese(page);
      } finally {
        await context.close();
        await site.close();
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  test("in the hosted editor, on the sample atlas", { timeout: 600_000 }, async () => {
    // The hosted editor's build carries the sample boards and their translations; no server
    // serves an atlas behind it.
    const out = await mkdtemp(path.join(tmpdir(), "gb-content-lang-hosted-"));
    try {
      const built = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", out, "--emptyOutDir"], {
        cwd: webDir,
        env: { ...process.env, VITE_GROUNDBOARD_HOSTED: "1" },
        encoding: "utf8",
      });
      expect(built.status, `${built.stdout}\n${built.stderr}`).toBe(0);
      const site = await listen(
        new Hono().use("/*", serveStatic({ root: path.relative(process.cwd(), out) })).fetch,
      );
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      try {
        const page = await context.newPage();
        await page.addInitScript(() => localStorage.setItem("groundboard.locale", "en"));
        await page.goto(`${site.origin}/index.html#/board/web--checkout`);
        await readsInJapanese(page);
      } finally {
        await context.close();
        await site.close();
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
