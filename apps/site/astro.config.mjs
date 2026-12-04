// @ts-check
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

// The project site: the home page at the root in English, with Vietnamese and Japanese
// translations under /vi/ and /ja/. The hosted editor is deployed beside it under /editor/
// (scripts/assemble-site.mjs), so links to it are absolute. Nothing here calls a third party
// at runtime: no analytics, no web fonts, and search stays off until the site has docs.
export default defineConfig({
  site: "https://groundboard.ohnice.app",
  integrations: [
    starlight({
      title: "groundboard",
      defaultLocale: "root",
      locales: {
        root: { label: "English", lang: "en" },
        vi: { label: "Tiếng Việt", lang: "vi" },
        ja: { label: "日本語", lang: "ja" },
      },
      favicon: "/favicon.svg",
      pagefind: false,
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/lamngockhuong/groundboard" },
      ],
      head: [{ tag: "meta", attrs: { name: "referrer", content: "no-referrer" } }],
    }),
  ],
});
