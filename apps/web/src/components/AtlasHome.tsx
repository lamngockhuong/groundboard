import { type Ref, useId, useMemo, useRef, useState } from "react";
import type { AtlasBoard, AtlasIndex } from "../api.ts";
import { atlasGrounding, groupSingular, needsAttention, statusLabel } from "../atlas-nav.ts";
import { atlasCoverage, type ContentLang, languageName } from "../content-lang.ts";
import { type MissingFlowGroup, missingFlowPlaces } from "../flow-hints.ts";
import { getLocale, t, tn } from "../i18n.ts";
import { formatRoute } from "../route.ts";
import { describeStamp } from "../stamp.ts";
import { Icon } from "./Icon.tsx";

function Stat({
  value,
  label,
  tone,
  onClick,
  controls,
  expanded,
}: {
  value: number;
  label: string;
  tone?: string;
  /** The figure opens the list behind it: the list's id and whether it is open. */
  onClick?: () => void;
  controls?: string;
  expanded?: boolean;
}) {
  const className = tone ? `stat stat-${tone}` : "stat";
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={`${className} stat-button`}
      onClick={onClick}
      aria-controls={controls}
      aria-expanded={expanded}
    >
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** Why a board needs a look, in words. */
function reason(board: AtlasBoard): string {
  if (board.status === "invalid") {
    return board.issues.length > 0
      ? tn("home.notValidIssues", board.issues.length)
      : t("home.notValid");
  }
  return tn("home.staleSources", board.staleSourceIds.length);
}

const kindLabel = (board: AtlasBoard) => groupSingular(board.kind).toLocaleLowerCase(getLocale());

/** Grounding of every claim in the atlas, as a bar with a legend in words. */
function Grounding({ atlas }: { atlas: AtlasIndex }) {
  const headingId = useId();
  const { code, spec, none } = atlasGrounding(atlas);
  const total = code + spec + none;
  if (total === 0) return null;
  const pct = (n: number) => `${(n / total) * 100}%`;
  return (
    <section className="card grounding-card" aria-labelledby={headingId}>
      <div className="card-head">
        <h3 id={headingId}>{t("home.grounding")}</h3>
        <span className="muted">{tn("home.claims", total)}</span>
      </div>
      <div className="grounding-bar" aria-hidden="true">
        <span className="fill-code" style={{ width: pct(code) }} />
        <span className="fill-spec" style={{ width: pct(spec) }} />
        <span className="fill-none" style={{ width: pct(none) }} />
      </div>
      <p className="grounding-legend">
        <span>
          <span className="swatch fill-code" aria-hidden="true" />
          {t("grounding.code")} <strong>{code}</strong>
        </span>
        <span>
          <span className="swatch fill-spec" aria-hidden="true" />
          {t("grounding.spec")} <strong>{spec}</strong>
        </span>
        <span>
          <span className="swatch fill-none" aria-hidden="true" />
          {t("grounding.none")} <strong>{none}</strong>
        </span>
      </p>
    </section>
  );
}

/**
 * How much of the atlas the language shown covers: the texts translated, the boards whose
 * translation is out of date (each a link), and the boards with none.
 */
function Coverage({ atlas, lang }: { atlas: AtlasIndex; lang: string }) {
  const headingId = useId();
  const coverage = useMemo(() => atlasCoverage(atlas, lang), [atlas, lang]);
  const name = languageName(lang);
  const summary = t("home.coverage", { lang: name, fresh: coverage.fresh, total: coverage.total });
  const stale = atlas.boards.filter((b) => coverage.staleBoards.includes(b.slug));
  return (
    <section className="card coverage-card" aria-labelledby={headingId}>
      <div className="card-head">
        <h3 id={headingId} lang={lang}>
          {name}
        </h3>
      </div>
      {coverage.total > 0 ? (
        <progress
          className="coverage-bar"
          value={coverage.fresh}
          max={coverage.total}
          aria-label={summary}
        />
      ) : null}
      <p>{summary}</p>
      {coverage.untranslated > 0 ? (
        <p className="muted">{tn("home.coverageUntranslated", coverage.untranslated)}</p>
      ) : null}
      {stale.length > 0 ? (
        <>
          <p className="muted">{tn("home.coverageStale", stale.length)}</p>
          <ul>
            {stale.map((board) => (
              <li key={board.slug}>
                <a href={formatRoute({ view: "board", slug: board.slug })}>{board.title}</a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** The boards opened in this browser, shown on the home page in place of a server's atlas. */
export interface LibraryHome {
  /** Nothing opened yet: the sample boards are listed. */
  sample: boolean;
  /** Storage failed, so the list lasts for this page load. */
  memoryOnly: boolean;
  onOpenFile: () => void;
  onClear: () => void;
}

function Attention({ atlas, library }: { atlas: AtlasIndex; library: boolean }) {
  const headingId = useId();
  const boards = needsAttention(atlas);
  return (
    <section className="card attention" aria-labelledby={headingId}>
      <div className="card-head">
        <h3 id={headingId}>{t("home.attention")}</h3>
        {boards.length > 0 ? <span className="count">{boards.length}</span> : null}
      </div>
      {boards.length === 0 ? (
        <p className="attention-clear">
          <Icon name="check" />
          {library ? t("library.allValid") : t("home.allClear")}
        </p>
      ) : (
        <ul>
          {boards.map((board) => (
            <li key={board.slug}>
              <span className={`status status-${board.status}`}>{statusLabel(board.status)}</span>
              <a href={formatRoute({ view: "board", slug: board.slug })}>{board.title}</a>
              <span className="muted">
                {kindLabel(board)} · {reason(board)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The elements that call an API or change state with no flow yet, by screen board. Each board is
 * a disclosure of its own, closed unless it is the only one, so a large atlas reads as a list of
 * boards with their counts. Each line opens the board with that element selected, where the
 * source panel offers the request to copy.
 */
function MissingFlows({
  id,
  groups,
  open,
  onToggle,
  ref,
}: {
  id: string;
  groups: MissingFlowGroup[];
  open: boolean;
  onToggle: (open: boolean) => void;
  ref: Ref<HTMLDetailsElement>;
}) {
  const total = groups.reduce((sum, g) => sum + g.items.length, 0);
  const endpoints = groups.reduce(
    (sum, g) => sum + g.items.filter((item) => item.endpoint !== undefined).length,
    0,
  );
  const elements = total - endpoints;
  // Two counts in one list: the elements, then the endpoints, each named only when present.
  const title = [
    elements > 0 ? tn("home.missingFlowsTitle", elements) : "",
    endpoints > 0 ? tn("home.missingFlowsEndpoints", endpoints) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const single = groups.length === 1;
  return (
    <details
      id={id}
      ref={ref}
      className="card missing-flows"
      open={open}
      onToggle={(e) => onToggle(e.currentTarget.open)}
    >
      <summary className="card-head missing-flows-summary">
        <span className="missing-flows-title">{title}</span>
        <span className="count">{total}</span>
      </summary>
      {elements > 0 ? (
        <p className="missing-flows-hint muted">{t("home.missingFlowsHint")}</p>
      ) : null}
      {endpoints > 0 ? (
        <p className="missing-flows-hint muted">{t("home.missingFlowsEndpointsHint")}</p>
      ) : null}
      {groups.map((group) => (
        <section key={group.slug} className="missing-flows-group">
          {/* The summary holds text only; the link to the board sits beside it, outside the
              disclosure, so it stays reachable while the group is closed. */}
          <details className="missing-flows-board" open={single}>
            <summary className="missing-flows-board-summary">
              <span className="missing-flows-board-title">{group.title}</span>
              <span className="count">{group.items.length}</span>
            </summary>
            <ul>
              {group.items.map((item) => (
                <li key={item.ref}>
                  {/* The whole line is the link, so its name reads role, label and ref in the
                      order they show, and two buttons both labelled Cancel stay apart. */}
                  <a
                    className="missing-flows-item"
                    href={formatRoute({ view: "board", slug: group.slug, node: item.nodeId })}
                    title={item.ref}
                  >
                    {item.endpoint ? (
                      <>
                        <span className="missing-flows-role">{t("nodeKind.endpoint")}</span>{" "}
                      </>
                    ) : item.role ? (
                      <>
                        <span className="missing-flows-role">
                          {t(`elementRole.${item.role}`)}
                        </span>{" "}
                      </>
                    ) : null}
                    {item.label ? (
                      <>
                        <span className="missing-flows-label">{item.label}</span>{" "}
                        <code className="missing-flows-ref">{item.shortRef}</code>
                      </>
                    ) : (
                      <code className="missing-flows-label">{item.shortRef}</code>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          </details>
          <a
            className="missing-flows-open"
            href={formatRoute({ view: "board", slug: group.slug })}
            aria-label={t("home.openBoardNamed", { title: group.title })}
          >
            {t("home.openBoard")}
          </a>
        </section>
      ))}
    </details>
  );
}

const LIBRARY_TITLE = {
  sample: "library.sampleTitle",
  empty: "library.emptyTitle",
  opened: "library.title",
} as const;
const LIBRARY_BODY = {
  sample: "library.sampleBody",
  empty: "library.emptyBody",
  opened: "library.subtitle",
} as const;

/** The atlas home: how many boards are in which state, how the claims are grounded, what to fix. */
export function AtlasHome({
  atlas,
  library,
  contentLang = "source",
}: {
  atlas: AtlasIndex;
  library?: LibraryHome;
  /** The language the boards are shown in; its coverage is shown when it is a translation. */
  contentLang?: ContentLang;
}) {
  const titleId = useId();
  const count = (status: AtlasBoard["status"]) =>
    atlas.boards.filter((b) => b.status === status).length;
  const missingGroups = useMemo(() => missingFlowPlaces(atlas), [atlas]);
  const missingCount = missingGroups.reduce((sum, g) => sum + g.items.length, 0);
  const [missingOpen, setMissingOpen] = useState(false);
  const missingRef = useRef<HTMLDetailsElement>(null);
  const missingId = useId();
  // A release build has no samples: with nothing opened, the list starts empty.
  const libraryKey = library?.sample ? "sample" : atlas.boards.length === 0 ? "empty" : "opened";

  return (
    <section className="atlas-home" aria-labelledby={titleId}>
      <div className="atlas-head">
        <h2 id={titleId}>{library ? t(LIBRARY_TITLE[libraryKey]) : t("home.title")}</h2>
        <p className="muted">{library ? t(LIBRARY_BODY[libraryKey]) : t("home.subtitle")}</p>
        {library?.memoryOnly ? (
          <p className="snapshot-note">
            <Icon name="alert" />
            <span>{t("library.memoryOnly")}</span>
          </p>
        ) : null}
        {library ? (
          <div className="library-actions">
            <button type="button" onClick={library.onOpenFile}>
              <Icon name="upload" />
              {t("library.openFiles")}
            </button>
            {libraryKey !== "opened" ? null : (
              <button type="button" className="secondary" onClick={library.onClear}>
                {t("library.clear")}
              </button>
            )}
          </div>
        ) : null}
        {atlas.exported ? (
          <p className="snapshot-note">
            <Icon name="alert" />
            <span>
              {describeStamp(atlas.exported)}. {t("common.snapshotNote")}
            </span>
          </p>
        ) : null}
      </div>

      {atlas.boards.length === 0 ? (
        <p className="empty">{t(library ? "library.examples" : "home.empty")}</p>
      ) : (
        <>
          <div className="stats">
            <Stat value={atlas.boards.length} label={t("home.boards")} />
            {count("ok") > 0 ? (
              <Stat
                value={count("ok")}
                label={library ? t("library.valid") : statusLabel("ok")}
                tone="ok"
              />
            ) : null}
            {count("stale") > 0 ? (
              <Stat value={count("stale")} label={statusLabel("stale")} tone="stale" />
            ) : null}
            {count("invalid") > 0 ? (
              <Stat value={count("invalid")} label={statusLabel("invalid")} tone="invalid" />
            ) : null}
            {missingCount > 0 ? (
              <Stat
                value={missingCount}
                label={t("home.missingFlows")}
                tone="stale"
                controls={missingId}
                expanded={missingOpen}
                onClick={() => {
                  setMissingOpen(true);
                  missingRef.current?.scrollIntoView({ block: "start" });
                  // Keyboard and screen reader users land on the list that just opened.
                  missingRef.current?.querySelector("summary")?.focus();
                }}
              />
            ) : null}
          </div>
          <Grounding atlas={atlas} />
          {contentLang !== "source" && atlas.languages?.includes(contentLang) ? (
            <Coverage atlas={atlas} lang={contentLang} />
          ) : null}
          <Attention atlas={atlas} library={library !== undefined} />
          {missingCount > 0 ? (
            <MissingFlows
              id={missingId}
              ref={missingRef}
              groups={missingGroups}
              open={missingOpen}
              onToggle={setMissingOpen}
            />
          ) : null}
        </>
      )}

      {atlas.problems.length > 0 ? (
        <details className="atlas-problems">
          <summary>
            <Icon name="alert" />
            {tn("home.problems", atlas.problems.length)}
          </summary>
          <ul>
            {atlas.problems.map((problem) => (
              <li key={`${problem.path}\u0000${problem.message}`}>
                <code>{problem.path || "(atlas)"}</code> {problem.message}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
