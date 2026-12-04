#!/usr/bin/env node
// Puts the project site together for GitHub Pages: the home page (apps/site, built with Astro)
// at the root and the hosted editor (apps/web `build:hosted`) under /editor/. The Pages
// workflow runs it, and so can anyone who wants to look at the result locally:
//
//   pnpm -C apps/site build
//   pnpm -C apps/web build:hosted
//   node scripts/assemble-site.mjs            # writes _site/
//   node scripts/assemble-site.mjs --out /tmp/gb-site
//
// Options: --site <dir> (default apps/site/dist), --editor <dir> (default apps/web/dist-hosted),
// --out <dir> (default _site). The output directory is emptied first. The script stops when a
// build is missing its index.html, or when the site already has an editor/ of its own, which
// the editor would otherwise overwrite.
import { cpSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const repo = path.resolve(import.meta.dirname, "..");

/** The pages worth listing once the site is assembled, relative to the output directory. */
export const EXPECTED = [
  "index.html",
  "vi/index.html",
  "ja/index.html",
  "404.html",
  "editor/index.html",
];

/**
 * Copies the site build into `out` and the editor build into `out/editor`, after emptying
 * `out`. Throws with a message naming the problem when either build is missing or the two
 * would overlap. Returns the expected pages that exist in `out`.
 */
export function assembleSite({ site, editor, out }) {
  if (!existsSync(path.join(site, "index.html"))) {
    throw new Error(`${site} has no index.html; run "pnpm -C apps/site build" first.`);
  }
  if (!existsSync(path.join(editor, "index.html"))) {
    throw new Error(`${editor} has no index.html; run "pnpm -C apps/web build:hosted" first.`);
  }
  if (existsSync(path.join(site, "editor"))) {
    throw new Error(`${site} has its own editor/, which the hosted editor would overwrite.`);
  }
  rmSync(out, { recursive: true, force: true });
  cpSync(site, out, { recursive: true });
  cpSync(editor, path.join(out, "editor"), { recursive: true });
  return EXPECTED.filter((page) => existsSync(path.join(out, page)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      site: { type: "string", default: path.join(repo, "apps", "site", "dist") },
      editor: { type: "string", default: path.join(repo, "apps", "web", "dist-hosted") },
      out: { type: "string", default: path.join(repo, "_site") },
    },
  });
  try {
    const pages = assembleSite({
      site: path.resolve(values.site),
      editor: path.resolve(values.editor),
      out: path.resolve(values.out),
    });
    console.log(`Assembled ${path.relative(process.cwd(), path.resolve(values.out)) || "."}:`);
    for (const page of pages) console.log(`  ${page}`);
    const missing = EXPECTED.filter((page) => !pages.includes(page));
    if (missing.length > 0) {
      console.error(`Missing: ${missing.join(", ")}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
