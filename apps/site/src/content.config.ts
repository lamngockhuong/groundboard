import { defineCollection } from "astro:content";
import { docsLoader, i18nLoader } from "@astrojs/starlight/loaders";
import { docsSchema, i18nSchema } from "@astrojs/starlight/schema";
import { z } from "astro/zod";
import { STEP_IDS } from "./components/landing/hero-board";

// The words of the home page's hero that Starlight's own `hero` has no field for: the fine
// print under the buttons and the board beside them. The paths and quotes the board shows are
// code, the same in every language, so they live in src/components/landing/hero-board.ts.
const landing = z.object({
  fine: z.string(),
  board: z.object({
    title: z.string(),
    question: z.string(),
    stepsLabel: z.string(),
    steps: z.array(z.object({ id: z.enum(STEP_IDS), label: z.string() })),
    checked: z.string(),
    open: z.object({
      cite: z.string(),
      path: z.string(),
      quote: z.string(),
      note: z.string(),
    }),
  }),
});

// `docs` holds the home page in each language now, and the /docs/ pages later.
// `i18n` holds the interface strings each language adds or overrides; the `site.*` keys are
// the header and footer of the home page.
export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({ extend: z.object({ landing: landing.optional() }) }),
  }),
  i18n: defineCollection({
    loader: i18nLoader(),
    schema: i18nSchema({
      extend: z.object({
        "site.home": z.string().optional(),
        "site.nav": z.string().optional(),
        "site.getStarted": z.string().optional(),
        "site.openEditor": z.string().optional(),
        "site.license": z.string().optional(),
        "site.source": z.string().optional(),
      }),
    }),
  }),
};
