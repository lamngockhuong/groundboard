import { readdir } from "node:fs/promises";
import { LIMITS, parseTranslation, type Translation } from "@groundboard/schema";
import { readConfined } from "./fs-confined.ts";

/** `<slug>.<lang>.json`: a board's translation into one language. */
export const TRANSLATION_FILE =
  /^([A-Za-z0-9][A-Za-z0-9_-]{0,99})\.([a-z]{2,3}(?:-[A-Z]{2})?)\.json$/;

export const translationFileName = (slug: string, lang: string) => `${slug}.${lang}.json`;

export type TranslationRead =
  | { status: "none" }
  | { status: "invalid"; warning: string }
  | { status: "ok"; translation: Translation; text: string };

/**
 * Reads `<slug>.<lang>.json` from the atlas directory `dir` (a real path), never through a
 * symlink and at most `LIMITS.translationBytes`. A missing file is `none`; one that cannot be
 * read, is not JSON, fails the translation schema or names another language than its file name
 * is `invalid`, with a warning that quotes no content.
 */
export async function readTranslationFile(
  dir: string,
  slug: string,
  lang: string,
): Promise<TranslationRead> {
  const name = translationFileName(slug, lang);
  const read = await readConfined(
    dir,
    name,
    { remaining: LIMITS.translationBytes },
    LIMITS.translationBytes,
    { noSymlink: true },
  );
  if (!read.ok) {
    return read.reason === "file not found"
      ? { status: "none" }
      : { status: "invalid", warning: `${name} ignored: the file ${read.reason}` };
  }
  let json: unknown;
  try {
    json = JSON.parse(read.text);
  } catch {
    return { status: "invalid", warning: `${name} ignored: not valid JSON` };
  }
  const parsed = parseTranslation(json);
  if (!parsed.ok) {
    const first = parsed.error[0];
    return {
      status: "invalid",
      warning: `${name} ignored: ${first ? `${first.path ? `${first.path}: ` : ""}${first.message}` : "it does not match the translation schema"}`,
    };
  }
  if (parsed.value.lang !== lang) {
    return {
      status: "invalid",
      warning: `${name} ignored: its "lang" is ${JSON.stringify(parsed.value.lang)}, not ${JSON.stringify(lang)} as its name says`,
    };
  }
  return { status: "ok", translation: parsed.value, text: read.text };
}

/**
 * The translation files directly in `dir`, as the languages of each slug, both sorted. Symlinks
 * and directories are skipped, and so is any name that is not `<slug>.<lang>.json`.
 */
export async function listTranslationFiles(dir: string): Promise<Map<string, string[]>> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out = new Map<string, string[]>();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = TRANSLATION_FILE.exec(entry.name);
    if (match === null) continue;
    const [, slug, lang] = match as unknown as [string, string, string];
    const langs = out.get(slug) ?? [];
    langs.push(lang);
    out.set(slug, langs);
  }
  for (const langs of out.values()) langs.sort();
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Every valid translation of a board, by language, and a warning for each invalid file. */
export async function readTranslationFiles(
  dir: string,
  slug: string,
  langs: readonly string[],
): Promise<{
  files: Array<{ lang: string; translation: Translation; text: string }>;
  warnings: string[];
}> {
  const files: Array<{ lang: string; translation: Translation; text: string }> = [];
  const warnings: string[] = [];
  for (const lang of langs) {
    const read = await readTranslationFile(dir, slug, lang);
    if (read.status === "ok") files.push({ lang, translation: read.translation, text: read.text });
    else if (read.status === "invalid") warnings.push(read.warning);
  }
  return { files, warnings };
}
