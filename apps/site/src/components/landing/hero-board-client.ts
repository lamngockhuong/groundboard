import type { SourceView } from "./hero-board.ts";

// Runs in the browser: choosing a step of the hero board marks it pressed and shows what it
// cites in the live region below the steps. Every string comes from the figure's
// data-sources, written by the server in the page's language.
export function initHeroBoard(figure: HTMLElement): void {
  const sources = JSON.parse(figure.dataset.sources ?? "{}") as Record<string, SourceView>;
  const buttons = figure.querySelectorAll<HTMLButtonElement>(".steps button");
  const path = figure.querySelector<HTMLElement>(".source-path");
  const quote = figure.querySelector<HTMLElement>(".source pre code");
  const state = figure.querySelector<HTMLElement>(".source-state");
  if (!path || !quote || !state) return;

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const source = sources[button.dataset.source ?? ""];
      if (!source) return;
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
      path.textContent = source.path;
      quote.textContent = source.quote;
      const dot = document.createElement("span");
      dot.className = `dot ${source.state}`;
      dot.setAttribute("aria-hidden", "true");
      state.replaceChildren(dot, source.note);
    });
  }
}
