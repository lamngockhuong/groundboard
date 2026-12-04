// The hero board: a few steps of the example shop app's "Place order" board. Choosing a step
// shows what it cites, as the viewer's source panel does. Paths and quotes are code and stay
// the same in every language; the words around them come from the page's frontmatter.

/**
 * The steps a page may list, in order. Every one but "open" cites code below; "open" is the
 * board's open question and cites nothing. The page's frontmatter is checked against this list,
 * so a mistyped id fails the build instead of turning that step into an open question.
 */
export const STEP_IDS = ["on-pay", "guard", "post", "open"] as const;
export type StepId = (typeof STEP_IDS)[number];

export type GroundingState = "ok" | "open";

export interface SourceView {
  path: string;
  quote: string;
  state: GroundingState;
  note: string;
}

export interface BoardStep {
  id: string;
  label: string;
  cite: string;
  state: GroundingState;
}

export interface BoardText {
  steps: { id: StepId; label: string }[];
  checked: string;
  open: { cite: string; path: string; quote: string; note: string };
}

interface CodeSource {
  cite: string;
  path: string;
  quote: string;
}

const CODE: Partial<Record<StepId, CodeSource>> = {
  "on-pay": {
    cite: "Checkout.tsx:11",
    path: "shop-web/src/screens/Checkout.tsx:11-12",
    quote: "const onPay = async () => { await placeOrder(form);",
  },
  guard: {
    cite: "api.ts:26",
    path: "shop-web/src/api.ts:26",
    quote: 'if (!form.acceptedTerms) throw new Error("the terms must be accepted");',
  },
  post: {
    cite: "api.ts:27",
    path: "shop-web/src/api.ts:27",
    quote: 'fetch("/api/orders", { method: "POST", body: JSON.stringify(form) })',
  },
};

/** The steps in the page's order, each with its citation chip; a step with no code is open. */
export function boardSteps(text: BoardText): BoardStep[] {
  return text.steps.map(({ id, label }) => {
    const code = CODE[id];
    return code
      ? { id, label, cite: code.cite, state: "ok" }
      : { id, label, cite: text.open.cite, state: "open" };
  });
}

/** What the source panel shows for each step, keyed by step id. */
export function boardSources(text: BoardText): Record<string, SourceView> {
  const sources: Record<string, SourceView> = {};
  for (const { id } of text.steps) {
    const code = CODE[id];
    sources[id] = code
      ? { path: code.path, quote: code.quote, state: "ok", note: text.checked }
      : { path: text.open.path, quote: text.open.quote, state: "open", note: text.open.note };
  }
  return sources;
}
