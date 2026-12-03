import { boardWordsFor } from "@groundboard/layout/board-words";
import { layoutBoard } from "@groundboard/layout/layout";
import { applyOverlay, type PlacedNote } from "@groundboard/layout/overlay";
import { renderExcalidraw, renderTranslation } from "@groundboard/render-excalidraw";
import {
  lintBoardText,
  lintOverlayText,
  lintUnknownFields,
  parseBoard,
  parseOverlay,
  parseTranslation,
  resolveTranslation,
} from "@groundboard/schema";

/**
 * The server's render pipeline, run in the browser: validate → layout → render. There are no
 * files to compare quotes with, so the scene says its sources were not checked.
 */
export type LocalRenderResult =
  | {
      status: "ok";
      scene: unknown;
      warnings: string[];
      /** Each valid translation given, drawn as a patch of `scene`, as the server answers it. */
      translations?: Record<string, unknown>;
    }
  | { status: "invalid"; issues: Array<{ path: string; message: string }>; warnings: string[] }
  | { status: "error"; message: string };

export async function renderBoardLocally(
  input: unknown,
  overlayInput?: unknown,
  translationInputs?: Readonly<Record<string, unknown>>,
): Promise<LocalRenderResult> {
  const parsed = parseBoard(input);
  if (!parsed.ok) return { status: "invalid", issues: parsed.error, warnings: [] };
  const board = parsed.value;
  try {
    let laidOut = await layoutBoard(board);
    const warnings = [...lintUnknownFields(input), ...lintBoardText(board)];
    let notes: PlacedNote[] = [];
    if (overlayInput !== undefined && overlayInput !== null) {
      // The same rule as the server's: an overlay that fails its schema is left out, with a warning.
      const overlay = parseOverlay(overlayInput);
      if (overlay.ok) {
        const applied = applyOverlay(laidOut, board, overlay.value);
        laidOut = applied.laidOut;
        notes = applied.notes;
        warnings.push(...applied.warnings, ...lintOverlayText(overlay.value));
      } else {
        warnings.push("overlay ignored: it does not match the overlay schema");
      }
    }
    const options = { sourcesChecked: null, ...(notes.length > 0 ? { notes } : {}) };
    const scene = renderExcalidraw(laidOut, board, options);
    const translations: Record<string, unknown> = {};
    for (const [lang, json] of Object.entries(translationInputs ?? {})) {
      // The same rules as the server's: a file that fails its schema or names another language
      // is left out with a warning, and a patch that would move a box is not drawn.
      const parsed = parseTranslation(json);
      if (!parsed.ok || parsed.value.lang !== lang) {
        warnings.push(
          `the ${lang} translation was ignored: it does not match the translation schema`,
        );
        continue;
      }
      const resolved = await resolveTranslation(board, parsed.value);
      try {
        const patch = renderTranslation({
          laidOut,
          board,
          scene,
          resolved,
          words: boardWordsFor(lang),
          options,
        });
        translations[lang] = { ...patch, coverage: resolved.coverage };
      } catch (error) {
        warnings.push(
          `the ${lang} translation was not drawn: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return {
      status: "ok",
      scene,
      warnings,
      ...(Object.keys(translations).length > 0 ? { translations } : {}),
    };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : String(error) };
  }
}
