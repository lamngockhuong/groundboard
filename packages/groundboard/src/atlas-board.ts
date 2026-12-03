import path from "node:path";
import { FIGMA_CACHE_DIR } from "@groundboard/schema";
import { MAX_BOARD_FILE_BYTES, staleSourceIds } from "./atlas.ts";
import { BOARD_FILE_SUFFIX, readConfined } from "./fs-confined.ts";
import type { RenderFn } from "./mcp/tools.ts";
import { readOverlayFile } from "./overlay-file.ts";
import { renderBoard } from "./pipeline.ts";
import type { ReferenceOptions } from "./references.ts";
import { listTranslationFiles, readTranslationFiles } from "./translation-file.ts";

export interface AtlasBoardOptions {
  /**
   * Draw the cached Figma image of each frame (`<dir>/.cache/figma`). `false` leaves them out;
   * an object keeps them and overrides the size caps.
   */
  references?: boolean | Pick<ReferenceOptions, "maxImageBytes" | "maxBoardBytes">;
  /** Lays the board out; defaults to the in-process pipeline. */
  render?: RenderFn;
  /**
   * Draw the board's translations (`<slug>.<lang>.json`) as patches of its scene. `false` leaves
   * the patches out, though the files still ride along in `translationFiles`.
   */
  translations?: boolean;
  /**
   * The languages of the board's translation files, from a caller that listed the atlas
   * directory once for every board (export, zip). Left out, the directory is listed here.
   */
  translationLangs?: readonly string[];
}

/** The files beside a board, as read: its layout overlay and its translations by language. */
interface BesideFiles {
  overlay?: string;
  /** Present only when the board has at least one valid translation. */
  translationFiles?: Record<string, string>;
}

/** One atlas board as `GET /api/atlas/boards/:slug` returns it, with its HTTP status. */
export type AtlasBoardResponse =
  | ({ status: 200; body: Record<string, unknown>; source: string } & BesideFiles)
  | { status: 404; body: { error: string } }
  | ({
      status: 422;
      body: { status: "invalid"; issues: unknown[]; warnings?: string[] };
      source: string;
    } & BesideFiles);

/**
 * Reads `<slug>.board.json` from the atlas directory `dir` (a real path, never through a
 * symlink), checks its sources against `root` and renders it, stale or not. The server's board
 * route and `groundboard export` both build their JSON here, so the two never differ. The slug
 * must already match `BOARD_SLUG`. Each response but a 404 carries `source`, the board file as
 * read, `overlay`, the layout overlay beside it when there is a valid one, and
 * `translationFiles`, its valid `<slug>.<lang>.json` files, which the export embeds beside the
 * rendered board. The overlay is applied and each translation drawn as a patch of the scene
 * (`body.translations`); an invalid file is left out with a warning.
 */
export async function renderAtlasBoard(
  dir: string,
  root: string,
  slug: string,
  options: AtlasBoardOptions = {},
): Promise<AtlasBoardResponse> {
  const read = await readConfined(
    dir,
    `${slug}${BOARD_FILE_SUFFIX}`,
    { remaining: MAX_BOARD_FILE_BYTES },
    MAX_BOARD_FILE_BYTES,
    { noSymlink: true },
  );
  if (!read.ok) return { status: 404, body: { error: "no such board" } };
  const overlay = await readOverlayFile(dir, slug);
  const langs = options.translationLangs ?? (await listTranslationFiles(dir)).get(slug) ?? [];
  const translationRead = await readTranslationFiles(dir, slug, langs);
  const beside: BesideFiles = {
    ...(overlay.status === "ok" ? { overlay: overlay.text } : {}),
    ...(translationRead.files.length > 0
      ? { translationFiles: Object.fromEntries(translationRead.files.map((f) => [f.lang, f.text])) }
      : {}),
  };
  let input: unknown;
  try {
    input = JSON.parse(read.text);
  } catch {
    return {
      status: 422,
      body: { status: "invalid", issues: [{ path: "", message: "the board is not valid JSON" }] },
      source: read.text,
      ...beside,
    };
  }
  const references = options.references ?? true;
  const render = options.render ?? renderBoard;
  const result = await render(input, {
    ...(overlay.status === "ok" ? { overlay: overlay.overlay } : {}),
    ...(translationRead.files.length > 0 && options.translations !== false
      ? { translations: translationRead.files.map((f) => f.translation) }
      : {}),
    checkSourcesRoot: root,
    onStaleSources: "render",
    ...(references
      ? {
          references: {
            dir: path.join(dir, FIGMA_CACHE_DIR),
            within: dir,
            ...(typeof references === "object" ? references : {}),
          },
        }
      : {}),
  });
  if (!result.ok || !result.scene) {
    return {
      status: 422,
      body: { status: "invalid", issues: result.issues, warnings: result.warnings },
      source: read.text,
      ...beside,
    };
  }
  const sources = (input as { sources?: Array<{ id?: unknown }> }).sources ?? [];
  return {
    status: 200,
    body: {
      scene: result.scene,
      status: result.stale ? "stale" : "ok",
      warnings: [
        ...result.warnings,
        ...(overlay.status === "invalid" ? [overlay.warning] : []),
        ...translationRead.warnings,
      ],
      staleSourceIds: staleSourceIds(result.staleIssues ?? [], sources),
      ...(result.references ? { references: result.references } : {}),
      ...(result.translations ? { translations: result.translations } : {}),
    },
    source: read.text,
    ...beside,
  };
}
