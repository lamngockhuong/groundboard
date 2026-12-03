import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  type Board,
  buildTranslation,
  columnSlug,
  LANG_CODE,
  parseBoard,
  parseTranslation,
  resolveTranslation,
  sensitiveTextKind,
  sourceHash,
  type TextSlot,
  type TranslatedEntry,
  type Translation,
  type TranslationCoverage,
  translatableTexts,
  translationEntry,
} from "@groundboard/schema";
import { BOARD_SLUG, MAX_BOARD_FILE_BYTES } from "../atlas.ts";
import { etagOf, writeAtlasFile } from "../board-write.ts";
import { BOARD_FILE_SUFFIX, listBoardFiles, readConfined } from "../fs-confined.ts";
import { OUTPUT_DIR } from "../mcp/file-access.ts";
import { readOverlayFile } from "../overlay-file.ts";
import { renderBoard } from "../pipeline.ts";
import {
  listTranslationFiles,
  readTranslationFile,
  translationFileName,
} from "../translation-file.ts";
import { resolveAtlasPaths } from "./atlas.ts";
import { CliError, type CliIO, EXIT, readJsonInput } from "./io.ts";

export const translateHelp = `Usage: groundboard translate <command> [options]

Work with the translations of the screen atlas: <slug>.<lang>.json beside each board, one per
language, holding each translated text with the hash of the text it was made from. This command
computes the hashes and writes the files; nothing else should.

Commands:
  status [--lang <lang>] [--json] [--no-overflow]
      Per board: its language, then for each translation how many texts are current, out of
      date and missing, keys of text the board no longer has, and the keys of texts that do not
      fit their box (lays each board out; --no-overflow skips that). Exits 0 however much is
      missing.
  pending <slug> --lang <lang> [--limit <n>]
      Print, as JSON, the texts of one board that have no current translation, in board order,
      each with the hash to send back, what kind of text it is, words that help translate it,
      and the previous translation when the text changed since.
  merge --lang <lang> <file|->
      Write translations: {"slug": "...", "entries": [{"key", "from", "text"}]}. An entry whose
      key is not on the board, whose "from" is not the hash of the text the board holds now, or
      whose text is empty, too long or looks like real data is refused and listed; the others
      are written. Keys of text the board no longer has are dropped. Exits 3 when any entry
      was refused. Never changes a board file.
  set-lang <lang> [slug...]
      Add "lang": "<lang>" right after "schemaVersion" in every board (or the ones named) that
      does not say its language, changing nothing else in the file.

Options:
      --root <path>        Project root (default .)
      --atlas-dir <path>   Directory of *.board.json inside the root (default <root>/${OUTPUT_DIR})
  -h, --help               Show this help
`;

interface Atlas {
  root: string;
  dir: string;
}

const MAX_PENDING_LIMIT = 10_000;

function langOption(value: string | undefined, required: boolean): string | undefined {
  if (value === undefined) {
    if (required) throw new CliError(EXIT.usage, "--lang is required");
    return undefined;
  }
  if (!LANG_CODE.test(value)) {
    throw new CliError(
      EXIT.usage,
      `--lang must be a language code such as ja, vi or pt-BR, not ${JSON.stringify(value.slice(0, 20))}`,
    );
  }
  return value;
}

function slugArg(value: string | undefined): string {
  if (value === undefined) throw new CliError(EXIT.usage, "name a board: its slug");
  if (!BOARD_SLUG.test(value)) {
    throw new CliError(EXIT.usage, `${JSON.stringify(value.slice(0, 120))} is not a board slug`);
  }
  return value;
}

/** A board of the atlas as written, and as parsed. */
async function loadBoard(dir: string, slug: string): Promise<{ text: string; board: Board }> {
  const read = await readConfined(
    dir,
    `${slug}${BOARD_FILE_SUFFIX}`,
    { remaining: MAX_BOARD_FILE_BYTES },
    MAX_BOARD_FILE_BYTES,
    { noSymlink: true },
  );
  if (!read.ok) {
    throw new CliError(
      read.reason === "file not found" ? EXIT.usage : EXIT.io,
      `${slug}${BOARD_FILE_SUFFIX}: the board file ${read.reason}`,
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(read.text);
  } catch {
    throw new CliError(EXIT.invalid, `${slug}${BOARD_FILE_SUFFIX} is not valid JSON`);
  }
  const parsed = parseBoard(json);
  if (!parsed.ok) {
    throw new CliError(
      EXIT.invalid,
      `${slug}${BOARD_FILE_SUFFIX} is not a valid board; run groundboard validate on it first`,
    );
  }
  return { text: read.text, board: parsed.value };
}

/** The board's translation into `lang` as it is on disk; a missing file is none, an invalid one an error. */
async function loadTranslation(
  dir: string,
  slug: string,
  lang: string,
): Promise<Translation | undefined> {
  const read = await readTranslationFile(dir, slug, lang);
  if (read.status === "invalid") throw new CliError(EXIT.invalid, read.warning);
  return read.status === "ok" ? read.translation : undefined;
}

/** What kind of text a slot holds, and words that are not translated but help translate it. */
function contextOf(board: Board, slot: TextSlot): { kind: string; context?: string } {
  const node = (id: string) => board.nodes.find((n) => n.id === id);
  switch (slot.section) {
    case "board":
      return { kind: `board ${slot.field}` };
    case "groups":
      return { kind: "group" };
    case "nodes": {
      const n = node(slot.id);
      if (n === undefined) return { kind: "node" };
      const kind = n.kind === "element" && n.role ? `${n.role} element` : n.kind;
      const field = slot.field === "label" ? "" : ` ${slot.field}`;
      const context =
        n.kind === "endpoint" && n.method && n.path
          ? `${n.method} ${n.path}`
          : slot.field !== "label"
            ? n.label
            : n.ref;
      return { kind: `${kind}${field}`, ...(context ? { context } : {}) };
    }
    case "columns": {
      const n = node(slot.id);
      const column = n?.columns?.find((c) => columnSlug(c.name) === slot.column);
      return {
        kind: "column note",
        ...(n && column ? { context: `${n.label}.${column.name}` } : {}),
      };
    }
    case "edges": {
      const edge = board.edges.find((e) => e.id === slot.id);
      if (edge === undefined) return { kind: "edge" };
      const from = node(edge.from)?.label ?? edge.from;
      const to = edge.to !== undefined ? (node(edge.to)?.label ?? edge.to) : edge.toRef;
      const kind = `${edge.kind ?? "edge"}${slot.field === "detail" ? " detail" : ""}`;
      return { kind, ...(to !== undefined ? { context: `${from} → ${to}` } : {}) };
    }
    case "fragments": {
      const fragment = board.fragments?.find((f) => f.id === slot.id);
      return { kind: `${fragment?.kind ?? "fragment"} fragment` };
    }
    case "operands": {
      const fragment = board.fragments?.find((f) => f.operands.some((o) => o.id === slot.id));
      return {
        kind: "guard",
        ...(fragment?.label ? { context: `${fragment.kind}: ${fragment.label}` } : {}),
      };
    }
  }
}

async function pendingCommand(
  atlas: Atlas,
  positionals: string[],
  values: { lang?: string; limit?: string },
  io: CliIO,
): Promise<number> {
  const [slugValue, ...extra] = positionals;
  if (extra.length > 0) throw new CliError(EXIT.usage, "pending takes one board");
  const slug = slugArg(slugValue);
  const lang = langOption(values.lang, true) as string;
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_PENDING_LIMIT)) {
    throw new CliError(EXIT.usage, `--limit must be a whole number from 1 to ${MAX_PENDING_LIMIT}`);
  }
  const { board } = await loadBoard(atlas.dir, slug);
  if (board.lang === undefined) {
    io.stderr(
      `warning: ${slug}${BOARD_FILE_SUFFIX} does not say its language; set it with groundboard translate set-lang <lang>\n`,
    );
  }
  const translation = await loadTranslation(atlas.dir, slug, lang);
  const entries: Array<Record<string, unknown>> = [];
  const texts = translatableTexts(board);
  const hashes = await Promise.all(texts.map((t) => sourceHash(t.text)));
  let total = 0;
  texts.forEach((item, i) => {
    const existing = translation ? translationEntry(translation, item.slot) : undefined;
    if (existing !== undefined && existing.from === hashes[i]) return;
    total++;
    if (limit !== undefined && entries.length >= limit) return;
    entries.push({
      key: item.key,
      from: hashes[i],
      source: item.text,
      max: item.max,
      ...contextOf(board, item.slot),
      ...(existing !== undefined ? { previous: existing.text } : {}),
    });
  });
  io.stdout(
    `${JSON.stringify(
      {
        slug,
        lang,
        sourceLang: board.lang ?? null,
        remaining: total,
        entries,
      },
      null,
      2,
    )}\n`,
  );
  return EXIT.ok;
}

interface MergeEntry {
  key: string;
  from: string;
  text: string;
}

function mergeInput(input: unknown): { slug: string; lang?: string; entries: MergeEntry[] } {
  const bad = (why: string) =>
    new CliError(
      EXIT.invalid,
      `the input must be {"slug", "entries": [{"key", "from", "text"}]}: ${why}`,
    );
  if (typeof input !== "object" || input === null || Array.isArray(input))
    throw bad("not an object");
  const { slug, lang, entries } = input as Record<string, unknown>;
  if (typeof slug !== "string" || !BOARD_SLUG.test(slug)) throw bad('"slug" is not a board slug');
  if (lang !== undefined && typeof lang !== "string") throw bad('"lang" is not a string');
  if (!Array.isArray(entries)) throw bad('"entries" is not an array');
  const out: MergeEntry[] = [];
  entries.forEach((entry, i) => {
    const e = entry as Record<string, unknown> | null;
    if (
      typeof e !== "object" ||
      e === null ||
      typeof e.key !== "string" ||
      typeof e.from !== "string" ||
      typeof e.text !== "string"
    ) {
      throw bad(`entries[${i}] needs "key", "from" and "text", all strings`);
    }
    out.push({ key: e.key, from: e.from, text: e.text });
  });
  return { slug, ...(lang !== undefined ? { lang } : {}), entries: out };
}

/** JSON as the atlas writes it: two-space indent and a final newline, so diffs stay small. */
const fileText = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

async function mergeCommand(
  atlas: Atlas,
  positionals: string[],
  values: { lang?: string },
  io: CliIO,
): Promise<number> {
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    throw new CliError(EXIT.usage, "merge takes one file of translations, or - for stdin");
  }
  const lang = langOption(values.lang, true) as string;
  const input = mergeInput(await readJsonInput(file, io));
  if (input.lang !== undefined && input.lang !== lang) {
    throw new CliError(EXIT.usage, `the input is in ${JSON.stringify(input.lang)}, not ${lang}`);
  }
  const { slug } = input;
  const { board } = await loadBoard(atlas.dir, slug);
  if (board.lang === lang) {
    throw new CliError(EXIT.usage, `${slug}${BOARD_FILE_SUFFIX} is written in ${lang} already`);
  }
  const texts = translatableTexts(board);
  const onBoard = new Map(texts.map((t) => [t.key, t]));
  const hashes = new Map(
    await Promise.all(texts.map(async (t) => [t.key, await sourceHash(t.text)] as const)),
  );
  const refused: string[] = [];
  const accepted = new Map<string, TranslatedEntry>();
  for (const entry of input.entries) {
    const item = onBoard.get(entry.key);
    const why =
      item === undefined
        ? "the board has no such text"
        : entry.from !== hashes.get(entry.key)
          ? "the text changed since it was read; run pending again"
          : entry.text.trim() === ""
            ? "the translation is empty"
            : entry.text.length > item.max
              ? `the translation is longer than ${item.max} characters`
              : sensitiveTextKind(entry.text) !== undefined
                ? `it looks like it contains ${sensitiveTextKind(entry.text)}; translations are committed, so replace real data with a placeholder`
                : undefined;
    if (why !== undefined) refused.push(`${entry.key.slice(0, 200)}: ${why}`);
    else accepted.set(entry.key, { text: entry.text, from: entry.from });
  }
  let dropped = 0;
  let written = 0;
  if (accepted.size > 0) {
    const result = await writeAtlasFile(atlas.dir, slug, `translation:${lang}`, (current) => {
      // Read again under the lock, so a translation written since is kept.
      const merged = new Map<string, TranslatedEntry>();
      if (current !== null) {
        let parsed: ReturnType<typeof parseTranslation>;
        try {
          parsed = parseTranslation(JSON.parse(current));
        } catch {
          return {
            ok: false,
            status: 422,
            error: `${translationFileName(slug, lang)} is not valid JSON; fix or delete it`,
          };
        }
        if (!parsed.ok || parsed.value.lang !== lang) {
          return {
            ok: false,
            status: 422,
            error: `${translationFileName(slug, lang)} is not a valid ${lang} translation; fix or delete it`,
          };
        }
        for (const { key, slot } of texts) {
          const entry = translationEntry(parsed.value, slot);
          if (entry !== undefined) merged.set(key, entry);
        }
        dropped = countEntries(parsed.value) - merged.size;
      }
      for (const [key, entry] of accepted) merged.set(key, entry);
      written = merged.size;
      return { ok: true, text: fileText(buildTranslation(board, lang, merged)) };
    });
    if (!result.ok) throw new CliError(EXIT.io, result.error);
  }
  for (const line of refused) io.stderr(`refused: ${line}\n`);
  io.stdout(
    accepted.size === 0
      ? `${translationFileName(slug, lang)} not written: no entry was accepted\n`
      : `wrote ${translationFileName(slug, lang)}: ${accepted.size} entr${accepted.size === 1 ? "y" : "ies"} merged, ${written} of ${texts.length} text(s) translated${dropped > 0 ? `, ${dropped} entr${dropped === 1 ? "y" : "ies"} for text the board no longer has dropped` : ""}${refused.length > 0 ? `, ${refused.length} refused` : ""}\n`,
  );
  return refused.length > 0 ? EXIT.invalid : EXIT.ok;
}

function countEntries(translation: Translation): number {
  let count = Object.keys(translation.board ?? {}).length;
  for (const group of Object.values(translation.groups ?? {})) count += Object.keys(group).length;
  for (const node of Object.values(translation.nodes ?? {})) {
    count += Object.keys(node).filter((k) => k !== "columns").length;
    count += Object.keys(node.columns ?? {}).length;
  }
  for (const section of [translation.edges, translation.fragments, translation.operands]) {
    for (const item of Object.values(section ?? {})) count += Object.keys(item).length;
  }
  return count;
}

/** `"schemaVersion": 1,` and the space after it, at the top level of a board file's text. */
const SCHEMA_VERSION_MEMBER = /"schemaVersion"(\s*):(\s*)1(\s*),([ \t]*\r?\n?[ \t]*)/;

/**
 * The board's text with `"lang": "<lang>"` added right after `"schemaVersion"`, in the spacing
 * the file already uses; undefined when that cannot be done without changing anything else.
 */
export function withLang(text: string, json: unknown, lang: string): string | undefined {
  const match = SCHEMA_VERSION_MEMBER.exec(text);
  if (match === null) return undefined;
  const [whole, beforeColon, afterColon, , after] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
  ];
  const member = `"lang"${beforeColon}:${afterColon}${JSON.stringify(lang)},${after}`;
  const at = match.index + whole.length;
  const result = text.slice(0, at) + member + text.slice(at);
  try {
    const parsed = JSON.parse(result) as Record<string, unknown>;
    return isDeepStrictEqual(parsed, { ...(json as Record<string, unknown>), lang })
      ? result
      : undefined;
  } catch {
    return undefined;
  }
}

async function setLangCommand(atlas: Atlas, positionals: string[], io: CliIO): Promise<number> {
  const [langValue, ...slugs] = positionals;
  const lang = langOption(langValue, true) as string;
  const targets =
    slugs.length > 0
      ? slugs.map(slugArg)
      : (await listBoardFiles(atlas.dir))
          .map((name) => name.slice(0, -BOARD_FILE_SUFFIX.length))
          .filter((slug) => BOARD_SLUG.test(slug));
  let added = 0;
  let already = 0;
  let failed = 0;
  for (const slug of targets) {
    const name = `${slug}${BOARD_FILE_SUFFIX}`;
    let read: { text: string; board: Board };
    try {
      read = await loadBoard(atlas.dir, slug);
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      io.stderr(`skipped: ${error.message}\n`);
      failed++;
      continue;
    }
    if (read.board.lang !== undefined) {
      if (read.board.lang === lang) already++;
      else {
        io.stderr(`skipped: ${name} says it is written in ${read.board.lang}; not changed\n`);
        failed++;
      }
      continue;
    }
    const json = JSON.parse(read.text) as unknown;
    const next = withLang(read.text, json, lang);
    if (next === undefined) {
      io.stderr(
        `skipped: ${name} does not start with "schemaVersion": 1 followed by another member; add "lang" by hand\n`,
      );
      failed++;
      continue;
    }
    const result = await writeAtlasFile(
      atlas.dir,
      slug,
      "board",
      () => ({ ok: true, text: next }),
      // Only the file just read is changed: an edit since then is not overwritten.
      etagOf(read.text),
    );
    if (!result.ok) {
      io.stderr(`skipped: ${name}: ${result.error}\n`);
      failed++;
      continue;
    }
    added++;
  }
  io.stdout(
    `"lang": "${lang}" added to ${added} board(s)${already > 0 ? `, ${already} said so already` : ""}${failed > 0 ? `, ${failed} skipped` : ""}\n`,
  );
  return failed > 0 ? EXIT.invalid : EXIT.ok;
}

interface BoardStatus {
  slug: string;
  lang: string | null;
  translations: Record<
    string,
    TranslationCoverage & {
      orphans: number;
      overflow?: number;
      overflowKeys?: string[];
      invalid?: true;
    }
  >;
}

/** The layout names the text of an element that overflows; a translation names it by its key. */
const PART_FIELD: Record<string, string> = {
  label: "label",
  guard: "guard",
  tag: "label",
  line: "label",
  caption: "label",
};

function overflowKey(board: Board, id: string, part: string): string {
  const field = PART_FIELD[part];
  const text = translatableTexts(board).find(
    (t) => "id" in t.slot && t.slot.id === id && t.slot.field === field,
  );
  return text?.key ?? `${id} (${part})`;
}

async function statusCommand(
  atlas: Atlas,
  values: { lang?: string; json?: boolean; "no-overflow"?: boolean },
  io: CliIO,
): Promise<number> {
  const only = langOption(values.lang, false);
  const files = await listTranslationFiles(atlas.dir);
  const slugs = (await listBoardFiles(atlas.dir))
    .map((name) => name.slice(0, -BOARD_FILE_SUFFIX.length))
    .filter((slug) => BOARD_SLUG.test(slug));
  const languages =
    only !== undefined
      ? [only]
      : [...new Set(slugs.flatMap((slug) => files.get(slug) ?? []))].sort();
  const boards: BoardStatus[] = [];
  const skipped: string[] = [];
  for (const [index, slug] of slugs.entries()) {
    if (!values.json && !values["no-overflow"] && slugs.length > 10) {
      io.stderr(`\r${index + 1}/${slugs.length} ${slug}`.padEnd(60));
    }
    let board: Board;
    try {
      board = (await loadBoard(atlas.dir, slug)).board;
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      skipped.push(error.message);
      continue;
    }
    const entry: BoardStatus = { slug, lang: board.lang ?? null, translations: {} };
    const valid: Translation[] = [];
    for (const lang of languages) {
      if (lang === board.lang) continue;
      const read = await readTranslationFile(atlas.dir, slug, lang);
      const empty: Translation = { schemaVersion: 1, lang };
      const translation = read.status === "ok" ? read.translation : empty;
      const resolved = await resolveTranslation(board, translation);
      entry.translations[lang] = {
        ...resolved.coverage,
        orphans: resolved.orphans.length,
        ...(read.status === "invalid" ? { invalid: true as const } : {}),
      };
      if (read.status === "ok") valid.push(read.translation);
    }
    if (!values["no-overflow"] && valid.length > 0) {
      const overlay = await readOverlayFile(atlas.dir, slug);
      const rendered = await renderBoard(board, {
        translations: valid,
        ...(overlay.status === "ok" ? { overlay: overlay.overlay } : {}),
      });
      for (const [lang, drawn] of Object.entries(rendered.translations ?? {})) {
        const counts = entry.translations[lang];
        if (!counts) continue;
        counts.overflow = drawn.overflow.length;
        if (drawn.overflow.length > 0)
          counts.overflowKeys = [
            ...new Set(drawn.overflow.map((o) => overflowKey(board, o.id, o.part))),
          ];
      }
    }
    boards.push(entry);
  }
  if (!values.json && !values["no-overflow"] && slugs.length > 10)
    io.stderr(`${"\r".padEnd(61)}\r`);
  const totals: Record<string, TranslationCoverage & { orphans: number; overflow?: number }> = {};
  for (const lang of languages) {
    const sum = { total: 0, fresh: 0, stale: 0, missing: 0, orphans: 0 } as TranslationCoverage & {
      orphans: number;
      overflow?: number;
    };
    for (const board of boards) {
      const t = board.translations[lang];
      if (t === undefined) continue;
      sum.total += t.total;
      sum.fresh += t.fresh;
      sum.stale += t.stale;
      sum.missing += t.missing;
      sum.orphans += t.orphans;
      if (t.overflow !== undefined) sum.overflow = (sum.overflow ?? 0) + t.overflow;
    }
    totals[lang] = sum;
  }
  for (const line of skipped) io.stderr(`skipped: ${line}\n`);
  if (values.json) {
    io.stdout(`${JSON.stringify({ languages, boards, totals }, null, 2)}\n`);
    return EXIT.ok;
  }
  let out = "";
  const counts = (t: BoardStatus["translations"][string]) =>
    `${t.fresh}/${t.total} current, ${t.stale} out of date, ${t.missing} missing${t.orphans > 0 ? `, ${t.orphans} orphaned` : ""}${t.overflow ? `, ${t.overflow} too long for their box` : ""}${t.invalid ? " (the file is invalid)" : ""}`;
  for (const board of boards) {
    out += `${board.slug} (${board.lang ?? "language not set"})\n`;
    for (const [lang, t] of Object.entries(board.translations)) {
      out += `  ${lang}: ${counts(t)}\n`;
      if (t.overflowKeys) out += `    too long: ${t.overflowKeys.join(", ")}\n`;
    }
  }
  if (languages.length === 0) out += "no translations yet\n";
  for (const [lang, t] of Object.entries(totals)) out += `total ${lang}: ${counts(t)}\n`;
  io.stdout(out);
  return EXIT.ok;
}

export async function translateCommand(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      root: { type: "string" },
      "atlas-dir": { type: "string" },
      lang: { type: "string" },
      limit: { type: "string" },
      json: { type: "boolean" },
      "no-overflow": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    io.stdout(translateHelp);
    return EXIT.ok;
  }
  const [sub, ...rest] = positionals;
  const commands = ["status", "pending", "merge", "set-lang"];
  if (sub === undefined || !commands.includes(sub)) {
    throw new CliError(EXIT.usage, `expected one of ${commands.join(", ")}\n\n${translateHelp}`);
  }
  const atlas = await resolveAtlasPaths(io.cwd, values.root, values["atlas-dir"], "--atlas-dir");
  switch (sub) {
    case "status":
      if (rest.length > 0) throw new CliError(EXIT.usage, "status takes no arguments");
      return statusCommand(atlas, values, io);
    case "pending":
      return pendingCommand(atlas, rest, values, io);
    case "merge":
      return mergeCommand(atlas, rest, values, io);
    default:
      return setLangCommand(atlas, rest, io);
  }
}
