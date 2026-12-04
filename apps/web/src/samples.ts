import { isLangCode } from "./content-lang.ts";
import type { LibraryEntry } from "./library.ts";

/**
 * The sample atlas shown while nothing has been opened: the small shop app of the repository's
 * examples, with the layout overlays and translations kept beside its boards. Loaded only when
 * needed, and never stored.
 */
const files = import.meta.glob<Record<string, unknown>>(
  "../../../examples/fixtures/.groundboard/*.board.json",
  { import: "default" },
);
const overlays = import.meta.glob<unknown>(
  "../../../examples/fixtures/.groundboard/*.overlay.json",
  { import: "default" },
);
const translations = import.meta.glob<unknown>(
  [
    "../../../examples/fixtures/.groundboard/*.*.json",
    "!../../../examples/fixtures/.groundboard/*.board.json",
    "!../../../examples/fixtures/.groundboard/*.overlay.json",
  ],
  { import: "default" },
);

/** The sample board shown first: the web app's overview. */
export const SAMPLE_START = "overview-web";

/** Files by path, each read when asked for, as `import.meta.glob` gives them. */
export type SampleFiles<T> = Record<string, () => Promise<T>>;

const fileName = (path: string) => path.split("/").pop() ?? path;
const slugOf = (path: string, suffix: RegExp) => fileName(path).replace(suffix, "");
/** `<slug>.<lang>.json`: a board's translation into one language. */
const TRANSLATION_FILE = /^(.+)\.([^.]+)\.json$/;

const loadAll = async <T, K>(
  found: SampleFiles<T>,
  key: (path: string) => K | null,
): Promise<Array<readonly [K, T]>> =>
  Promise.all(
    Object.entries(found).flatMap(([path, load]) => {
      const k = key(path);
      return k === null ? [] : [load().then((value) => [k, value] as const)];
    }),
  );

/**
 * Library entries from sample files: each board with its overlay and its translations, by
 * language, when files beside it give them. A translation is a `<slug>.<lang>.json` whose
 * `<lang>` is a language code; any other file, and a translation of no board, is left out.
 */
export async function samplesFrom(
  boards: SampleFiles<Record<string, unknown>>,
  overlayFiles: SampleFiles<unknown>,
  translationFiles: SampleFiles<unknown>,
): Promise<LibraryEntry[]> {
  const overlayBySlug = new Map(
    await loadAll(overlayFiles, (path) => slugOf(path, /\.overlay\.json$/)),
  );
  const translationsBySlug = new Map<string, Record<string, unknown>>();
  const loaded = await loadAll(translationFiles, (path) => {
    const match = TRANSLATION_FILE.exec(fileName(path));
    return match && isLangCode(match[2]) ? { slug: match[1] as string, lang: match[2] } : null;
  });
  for (const [{ slug, lang }, translation] of loaded) {
    translationsBySlug.set(slug, { ...translationsBySlug.get(slug), [lang]: translation });
  }
  const entries = await Promise.all(
    Object.entries(boards).map(async ([path, load]): Promise<LibraryEntry> => {
      const slug = slugOf(path, /\.board\.json$/);
      const overlay = overlayBySlug.get(slug);
      const translated = translationsBySlug.get(slug);
      return {
        slug,
        input: { type: "board" as const, board: await load() },
        openedAt: 0,
        ...(overlay === undefined ? {} : { overlay }),
        ...(translated === undefined ? {} : { translations: translated }),
      };
    }),
  );
  return entries.sort((a, b) => (a.slug < b.slug ? -1 : 1));
}

export async function loadSamples(): Promise<LibraryEntry[]> {
  return samplesFrom(files, overlays, translations);
}
