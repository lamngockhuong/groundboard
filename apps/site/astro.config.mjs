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
      // The /docs/ pages to come (src/content/docs/docs/, vi/docs/, ja/docs/) fill this group.
      // The home page uses the splash template, which shows no sidebar.
      sidebar: [
        {
          label: "Docs",
          translations: { vi: "Tài liệu", ja: "ドキュメント" },
          items: [{ autogenerate: { directory: "docs" } }],
        },
      ],
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/lamngockhuong/groundboard" },
      ],
      head: [{ tag: "meta", attrs: { name: "referrer", content: "no-referrer" } }],
      // The home page keeps its own design (DESIGN.md): its header, hero and footer replace
      // Starlight's, and its tokens become Starlight's colours.
      components: {
        Header: "./src/components/starlight/Header.astro",
        Hero: "./src/components/starlight/Hero.astro",
        Footer: "./src/components/starlight/Footer.astro",
      },
      customCss: ["./src/styles/site.css", "./src/styles/theme.css"],
    }),
  ],
});
