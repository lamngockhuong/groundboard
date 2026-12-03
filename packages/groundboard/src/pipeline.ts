import {
  applyOverlay,
  boardWordsFor,
  type Direction,
  type LaidOutBoard,
  layoutBoard,
  layoutInWorker,
  type PlacedNote,
  type TextOverflow,
} from "@groundboard/layout";
import {
  type ExcalidrawScene,
  type RenderOptions,
  renderExcalidraw,
  renderTranslation,
  type SourcesChecked,
} from "@groundboard/render-excalidraw";
import {
  type Board,
  type Issue,
  LIMITS,
  lintBoardText,
  lintOverlayText,
  lintUnknownFields,
  parseBoard,
  parseOverlay,
  resolveTranslation,
  type Translation,
  type TranslationCoverage,
} from "@groundboard/schema";
import { checkSources } from "./check-sources.ts";
import {
  type LoadedReferences,
  loadReferences,
  type ReferenceCount,
  type ReferenceOptions,
} from "./references.ts";

export type OutputFormat = "excalidraw";
export const OUTPUT_FORMATS: readonly OutputFormat[] = ["excalidraw"];

export interface RenderBoardOptions {
  to?: OutputFormat;
  /** Overrides the board's own `direction`; without either, the layout runs right. */
  direction?: Direction;
  /** Check every cited quote against the files under this directory. */
  checkSourcesRoot?: string;
  /** Run layout in a worker thread with this hard time limit (used by the HTTP server). */
  workerTimeoutMs?: number;
  /**
   * What a failed source check does: `fail` (default) stops rendering; `render` draws the
   * board anyway, marked "Sources NOT checked", and reports it as stale. A board whose
   * schema check fails is never rendered.
   */
  onStaleSources?: "fail" | "render";
  /**
   * Draw the cached Figma image of each frame beside it, read from this cache directory.
   * Off unless given; MCP `render_board` never passes it.
   */
  references?: ReferenceOptions;
  /**
   * The board's layout overlay (`<slug>.overlay.json`), as read: moved boxes and drawn notes.
   * One that fails its schema is left out with a warning; the board still renders.
   */
  overlay?: unknown;
  /**
   * The board's translations, already read and parsed, at most one per language. Each is drawn
   * into the source's layout as a patch of the source scene; layout still runs once.
   */
  translations?: readonly Translation[];
}

/** One translation of a rendered board: a patch of its scene, and how much of it is current. */
export interface RenderedTranslation {
  /** Elements to put in place of the source scene's elements of the same id. */
  elements: ExcalidrawScene["elements"];
  coverage: TranslationCoverage;
  /** Translated texts that do not fit the room their source had. */
  overflow: TextOverflow[];
  /** Items none of whose texts is translated: their elements carry no state. */
  untranslated: string[];
}

export interface RenderBoardResult {
  ok: boolean;
  scene?: ExcalidrawScene;
  /** Errors that stopped rendering: invalid board or failed source check. */
  issues: Issue[];
  /** Things the caller should know that did not stop rendering. */
  warnings: string[];
  sourcesChecked: SourcesChecked | null;
  /** With `onStaleSources: "render"`: the board rendered although its source check failed. */
  stale?: boolean;
  /** The source-check issues of a stale board. */
  staleIssues?: Issue[];
  /** With `references`: frames that cite a Figma frame, and how many of them were drawn. */
  references?: ReferenceCount;
  /** With `translations`: each one drawn, by language. Absent when none was given. */
  translations?: Record<string, RenderedTranslation>;
}

export const SOURCES_NOT_CHECKED =
  "sources not checked: citations were not compared with any files, and the board says so";

export interface ValidateResult {
  ok: boolean;
  board?: Board;
  issues: Issue[];
  warnings: string[];
  sourcesChecked: SourcesChecked | null;
}

/** Validates a board and, when a root is given, checks its sources against the files. */
export async function validateBoard(
  input: unknown,
  options: Pick<RenderBoardOptions, "checkSourcesRoot"> = {},
): Promise<ValidateResult> {
  const fieldWarnings = lintUnknownFields(input);
  const parsed = parseBoard(input);
  if (!parsed.ok) {
    return { ok: false, issues: parsed.error, warnings: fieldWarnings, sourcesChecked: null };
  }
  const board = parsed.value;
  const textWarnings = [...fieldWarnings, ...lintBoardText(board)];
  if (options.checkSourcesRoot === undefined) {
    return {
      ok: true,
      board,
      issues: [],
      warnings: [SOURCES_NOT_CHECKED, ...textWarnings],
      sourcesChecked: null,
    };
  }
  const checked = await checkSources(board, options.checkSourcesRoot);
  return {
    ok: checked.issues.length === 0,
    board,
    issues: checked.issues,
    warnings: textWarnings,
    sourcesChecked: checked.sourcesChecked,
  };
}

/** validate → (check sources) → layout → render. Every surface (CLI, MCP, HTTP) calls this. */
export async function renderBoard(
  input: unknown,
  options: RenderBoardOptions = {},
): Promise<RenderBoardResult> {
  const to = options.to ?? "excalidraw";
  if (!OUTPUT_FORMATS.includes(to)) {
    return {
      ok: false,
      issues: [{ path: "", message: `unknown output format ${JSON.stringify(to)}` }],
      warnings: [],
      sourcesChecked: null,
    };
  }
  const validated = await validateBoard(input, options);
  // A parsed board that only failed its source check is stale, and may still be drawn.
  const stale = !validated.ok && validated.board !== undefined;
  if (!validated.board || (stale && options.onStaleSources !== "render")) {
    return {
      ok: false,
      issues: validated.issues,
      warnings: validated.warnings,
      sourcesChecked: null,
    };
  }
  const board = validated.board;
  const direction = options.direction;
  const references: LoadedReferences | undefined =
    options.references === undefined ? undefined : await loadReferences(board, options.references);
  const sizes = references !== undefined && references.cached > 0 ? references.sizes : undefined;
  const laidOut: LaidOutBoard =
    options.workerTimeoutMs !== undefined
      ? await layoutInWorker(board, {
          ...(direction ? { direction } : {}),
          timeoutMs: options.workerTimeoutMs,
          ...(sizes ? { references: sizes } : {}),
        })
      : await layoutBoard(board, {
          ...(direction ? { direction } : {}),
          ...(sizes ? { references: sizes } : {}),
        });
  const overlaid = withOverlay(laidOut, board, options.overlay);
  const sourcesChecked = stale ? null : validated.sourcesChecked;
  const renderOptions: RenderOptions = {
    sourcesChecked,
    ...(sizes && references ? { references: references.images } : {}),
    ...(overlaid.notes.length > 0 ? { notes: overlaid.notes } : {}),
  };
  const scene = renderExcalidraw(overlaid.laidOut, board, renderOptions);
  const translations: Record<string, RenderedTranslation> = {};
  const translationWarnings: string[] = [];
  const wanted = [...(options.translations ?? [])].sort((a, b) => a.lang.localeCompare(b.lang));
  const drawn = wanted.slice(0, LIMITS.translationsPerBoard);
  if (wanted.length > drawn.length) {
    const left = wanted.slice(drawn.length).map((t) => t.lang);
    translationWarnings.push(
      `${left.length} translation(s) not drawn, more than ${LIMITS.translationsPerBoard} per board: ${left.join(", ")}`,
    );
  }
  for (const translation of drawn) {
    const resolved = await resolveTranslation(board, translation);
    try {
      const patch = renderTranslation({
        laidOut: overlaid.laidOut,
        board,
        scene,
        resolved,
        words: boardWordsFor(translation.lang),
        options: renderOptions,
      });
      translations[translation.lang] = {
        elements: patch.elements,
        coverage: resolved.coverage,
        overflow: patch.overflow,
        untranslated: patch.untranslated,
      };
    } catch (error) {
      translationWarnings.push(
        `the ${translation.lang} translation was not drawn: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return {
    ok: true,
    scene,
    issues: [],
    warnings: [
      ...validated.warnings,
      ...wideBoardWarning(board, laidOut, direction),
      ...(references?.warnings ?? []),
      ...overlaid.warnings,
      ...translationWarnings,
    ],
    sourcesChecked,
    ...(stale ? { stale: true, staleIssues: validated.issues } : {}),
    ...(references ? { references: { frames: references.frames, cached: references.cached } } : {}),
    ...(options.translations !== undefined ? { translations } : {}),
  };
}

/** A flow board this many times wider than tall is a long chain laid out sideways. */
export const WIDE_BOARD_RATIO = 2.5;
/** Fewer nodes than this never make a chain long enough to be worth turning. */
export const WIDE_BOARD_MIN_NODES = 8;
/** A board narrower than this, in pixels at scale 1, reads well whichever way it runs. */
export const WIDE_BOARD_MIN_WIDTH = 3000;
/** Kinds of the atlas's overview, API, database and batch boards, which are wide by design. */
const ATLAS_KINDS = new Set(["screen", "resource", "endpoint", "table", "job"]);

/**
 * A warning for a flow, state machine or cause tree that lays out wider than a screen and much
 * wider than tall, with no direction chosen by the board or the caller: a long chain reads better
 * top to bottom.
 */
export function wideBoardWarning(
  board: Board,
  laidOut: Pick<LaidOutBoard, "width" | "height" | "sequence">,
  direction: Direction | undefined,
): string[] {
  if (direction !== undefined || board.direction !== undefined) return [];
  if (laidOut.sequence !== undefined || board.nodes.length < WIDE_BOARD_MIN_NODES) return [];
  if (board.nodes.some((n) => ATLAS_KINDS.has(n.kind))) return [];
  if (laidOut.width <= WIDE_BOARD_MIN_WIDTH) return [];
  if (laidOut.width <= WIDE_BOARD_RATIO * laidOut.height) return [];
  const size = `${Math.round(laidOut.width)}×${Math.round(laidOut.height)}`;
  return [
    `the board lays out ${size} px; a long chain reads better top to bottom: set "direction": "down"`,
  ];
}

/**
 * Applies a layout overlay read from disk or sent by the viewer. A missing overlay changes
 * nothing; one that fails its schema is left out with a warning, never failing the board.
 */
export function withOverlay(
  laidOut: LaidOutBoard,
  board: Board,
  raw: unknown,
): { laidOut: LaidOutBoard; notes: PlacedNote[]; warnings: string[] } {
  if (raw === undefined || raw === null) return { laidOut, notes: [], warnings: [] };
  const parsed = parseOverlay(raw);
  if (!parsed.ok) {
    const first = parsed.error[0];
    return {
      laidOut,
      notes: [],
      warnings: [
        `overlay ignored: it does not match the overlay schema${first ? ` (${first.path ? `${first.path}: ` : ""}${first.message})` : ""}`,
      ],
    };
  }
  const applied = applyOverlay(laidOut, board, parsed.value);
  return { ...applied, warnings: [...applied.warnings, ...lintOverlayText(parsed.value)] };
}
