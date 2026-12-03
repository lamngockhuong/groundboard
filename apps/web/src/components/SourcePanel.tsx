import {
  DEFINING_KINDS as DEFINERS,
  FRAGMENT_KINDS,
  type HandlerShape,
  MESSAGE_TYPES,
  PARTICIPANT_CATEGORIES,
} from "@groundboard/schema";
import { useEffect, useRef, useState } from "react";
import type { AtlasIndex, AtlasPlace } from "../api.ts";
import { boardDefiningRef } from "../atlas-nav.ts";
import { copyText, flowPrompt } from "../flow-hints.ts";
import { t } from "../i18n.ts";
import {
  type Citation,
  type DataEdge,
  formatLocation,
  type Grounding,
  isCheckedCitation,
  isCodeCitation,
  isStale,
  type NodeCitations,
} from "../sources.ts";
import { Icon } from "./Icon.tsx";

interface SourcePanelProps {
  nodes: NodeCitations[];
  /** Set when the viewer serves an atlas: adds where each ref appears. */
  atlas?: AtlasIndex | null;
  /** The atlas board on screen, so the selected node is left out of its own list. */
  currentSlug?: string | null;
  /** Ids of the sources the board check found changed; empty for a pasted board. */
  staleSourceIds?: readonly string[];
  /** Refs of elements that call an API or change state with no flow yet. */
  missingFlows?: ReadonlySet<string>;
  onOpen?: (place: AtlasPlace) => void;
  /** Selects a node or a message of the board on screen, as a deep link would. */
  onFocus?: (id: string) => void;
  /** The language the board's text is shown in, when a translation is on screen. */
  textLang?: string;
  /** The language the board is written in, when it says. */
  sourceLang?: string;
}

/** The languages of a selected item's texts: what screen readers pronounce them in. */
interface TextLangs {
  shown?: string | undefined;
  source?: string | undefined;
}

/** The language a field of a node is shown in: the translation's when current, else the source's. */
function langOf(node: NodeCitations, field: string, langs: TextLangs): string | undefined {
  return node.translation?.[field] === "fresh" ? langs.shown : langs.source;
}

const ORIGINAL_ORDER = [
  ["label", null],
  ["action", "sources.action"],
  ["unresolved", "sources.unresolved"],
  ["detail", null],
  ["guard", "sequence.guard"],
] as const;

/**
 * Shown in a language: whether any text of the item is out of date or not translated (each
 * then shows its source), and the texts as written, one click away.
 */
function TranslationNote({ node, langs }: { node: NodeCitations; langs: TextLangs }) {
  const states = Object.values(node.translation ?? {});
  const original = node.original;
  const stale = states.includes("stale");
  const missing = states.includes("missing");
  if (!stale && !missing && original === undefined) return null;
  return (
    <div className="panel-block translation-note">
      {stale || missing ? (
        <p className="translation-states">
          {stale ? (
            <span className="badge translation-stale" title={t("sources.translationStaleTitle")}>
              {t("sources.translationStale")}
              <span className="visually-hidden">: {t("sources.translationStaleTitle")}</span>
            </span>
          ) : null}
          {missing ? (
            <span className="badge" title={t("sources.translationMissingTitle")}>
              {t("sources.translationMissing")}
              <span className="visually-hidden">: {t("sources.translationMissingTitle")}</span>
            </span>
          ) : null}
        </p>
      ) : null}
      {original !== undefined ? (
        <details className="original-text">
          <summary>{t("sources.original")}</summary>
          {ORIGINAL_ORDER.map(([field, heading]) => {
            const text = original[field];
            if (text === undefined) return null;
            return (
              <p key={field}>
                {heading ? <strong>{t(heading)} </strong> : null}
                <span lang={langs.source}>{text}</span>
              </p>
            );
          })}
        </details>
      ) : null}
    </div>
  );
}

const NO_MISSING: ReadonlySet<string> = new Set();
const NO_STALE: ReadonlySet<string> = new Set();

const NONE_STALE: ReadonlySet<string> = new Set();
const groundingLabel = (grounding: Grounding) => t(`grounding.${grounding}`);

/** Node kinds that define a ref rather than point at one. */
/** Node kinds that define their ref (a screen, an element, a resource, an endpoint...). */
const DEFINING_KINDS: ReadonlySet<string> = DEFINERS;

/**
 * Whether a node points at its ref rather than defining it: a node of a kind that never defines
 * one, or a node of a defining kind that the atlas lists among the ref's uses, such as a screen's
 * copy of a shared layout's element.
 */
function pointsAtRef(
  node: Pick<NodeCitations, "kind" | "ref" | "nodeId" | "edgeId">,
  atlas: AtlasIndex | null,
  currentSlug: string | null,
): boolean {
  if (node.ref === undefined || node.edgeId !== undefined) return false;
  if (!DEFINING_KINDS.has(node.kind)) return true;
  const entry = atlas?.refs.find((r) => r.ref === node.ref);
  const isSelf = (p: AtlasPlace) =>
    p.slug === currentSlug && p.nodeId === node.nodeId && p.edgeId === undefined;
  return entry?.usedIn.some(isSelf) === true && !entry.definedIn.some(isSelf);
}

/** `dir/` and `file` of a repository path; `dir` is empty for a file at the root. */
function splitPath(path: string): { dir: string; file: string } {
  const at = path.lastIndexOf("/");
  return at < 0
    ? { dir: "", file: path }
    : { dir: path.slice(0, at + 1), file: path.slice(at + 1) };
}

/**
 * Where a source is. A file is shown by its name and lines first and its folder after, dimmed,
 * since the name is what tells two citations apart. A link when the scene gave a safe URL,
 * code text otherwise.
 */
function Location({ source }: { source: Citation }) {
  const url = "url" in source ? source.url : undefined;
  if (source.kind === undefined || source.kind === "code" || source.kind === "doc") {
    const { dir, file } = splitPath(source.path);
    const lines =
      source.endLine !== undefined && source.endLine !== source.line
        ? `${source.line}-${source.endLine}`
        : `${source.line}`;
    const name = (
      <>
        {source.kind === "doc" ? (
          <span className="source-kind">{t("sources.document")} </span>
        ) : null}
        <span className="source-file">{file}</span>
        <span className="source-line">:{lines}</span>
      </>
    );
    return (
      <>
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" title={formatLocation(source)}>
            {name}
          </a>
        ) : (
          <code title={formatLocation(source)}>{name}</code>
        )}
        {dir ? (
          <span className="source-dir" title={source.path}>
            {dir}
          </span>
        ) : null}
      </>
    );
  }
  // Figma, link and mockup locations already start with their kind.
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {formatLocation(source)}
    </a>
  ) : (
    <code>{formatLocation(source)}</code>
  );
}

function SourceItem({ source, stale }: { source: Citation; stale: boolean }) {
  const quote = "quote" in source ? source.quote : undefined;
  return (
    <li className={stale ? "source stale" : "source"}>
      <div className="source-location">
        <Location source={source} />
        {source.kind === "link" && source.host ? (
          <span className="muted"> ({source.host})</span>
        ) : null}
        {source.kind === "mockup" && source.path !== undefined ? (
          <span className="muted"> {source.label}</span>
        ) : null}
        {isCheckedCitation(source) ? null : (
          <span className="muted"> {t("sources.notChecked")}</span>
        )}
      </div>
      {stale ? (
        <p className="stale-note">
          <Icon name="alert" />
          <span>{t("sources.staleNote")}</span>
        </p>
      ) : null}
      {quote ? <pre className="quote">{quote}</pre> : null}
    </li>
  );
}

/** The cited sources, code first and then the specification, each in board order. */
function SourceList({ sources, stale }: { sources: Citation[]; stale: ReadonlySet<string> }) {
  const ordered = [...sources.filter(isCodeCitation), ...sources.filter((s) => !isCodeCitation(s))];
  return (
    <ul className="source-list">
      {ordered.map((source) => (
        <SourceItem
          key={`${source.id}:${formatLocation(source)}`}
          source={source}
          stale={isStale(source, stale)}
        />
      ))}
    </ul>
  );
}

/** The screen a navigation or a ref chip points at, as one card that opens its board. */
function Target({
  target,
  atlas,
  currentSlug,
  onOpen,
}: {
  target: string;
  atlas: AtlasIndex | null;
  currentSlug: string | null;
  onOpen?: (place: AtlasPlace) => void;
}) {
  const defining = atlas ? boardDefiningRef(atlas, target) : null;
  const board = defining ? atlas?.boards.find((b) => b.slug === defining.slug) : undefined;
  return (
    <div className="panel-block">
      <h4 className="panel-section">{t("sources.leadsTo")}</h4>
      <div className="target-card">
        <div className="target-text">
          <span className="target-title">{board?.title ?? target}</span>
          <code className="target-ref">{target}</code>
        </div>
        {defining && onOpen && defining.slug !== currentSlug ? (
          <button type="button" className="secondary" onClick={() => onOpen(defining)}>
            {t("sources.open")}
            <Icon name="next" size={14} />
          </button>
        ) : defining ? (
          <span className="muted">{t("sources.onThisBoard")}</span>
        ) : atlas ? (
          <span className="muted">{t("sources.noDefinition")}</span>
        ) : null}
      </div>
    </div>
  );
}

interface Place extends AtlasPlace {
  title: string;
}

/**
 * The other boards that carry the ref, folded away: the boards that define it, then the nodes
 * that point at it. A node drawn the same way on many boards (a shared navigation bar) is one
 * line with how many boards it is on, opened to list them.
 */
function Appearances({
  node,
  refName,
  atlas,
  currentSlug,
  onOpen,
}: {
  node: NodeCitations;
  refName: string;
  atlas: AtlasIndex;
  currentSlug: string | null;
  onOpen: (place: AtlasPlace) => void;
}) {
  const entry = atlas.refs.find((r) => r.ref === refName);
  const isSelf = (p: AtlasPlace) =>
    p.slug === currentSlug &&
    (node.edgeId !== undefined
      ? p.edgeId === node.edgeId
      : p.nodeId === node.nodeId && p.edgeId === undefined);
  const titled = (p: AtlasPlace): Place => ({
    ...p,
    title: atlas.boards.find((b) => b.slug === p.slug)?.title ?? p.slug,
  });
  const defined = (entry?.definedIn ?? []).filter((p) => !isSelf(p)).map(titled);
  const used = (entry?.usedIn ?? []).filter((p) => !isSelf(p)).map(titled);
  const byNode = new Map<string, Place[]>();
  for (const place of used) byNode.set(place.nodeId, [...(byNode.get(place.nodeId) ?? []), place]);
  const total = defined.length + used.length;
  if (total === 0) return null;
  const definesIt =
    DEFINING_KINDS.has(node.kind) &&
    node.edgeId === undefined &&
    !pointsAtRef(node, atlas, currentSlug);

  const placeButton = (place: Place, via?: string) => (
    <button type="button" className="link" onClick={() => onOpen(place)}>
      {place.title}
      {via ? <span className="muted"> · {via}</span> : null}
    </button>
  );

  return (
    <details className="appearances panel-block">
      <summary>
        {definesIt ? t("sources.linkHere") : t("sources.sameTarget")}
        <span className="count">{total}</span>
      </summary>
      {defined.length > 0 ? (
        <>
          <h5>{t("sources.definedOn")}</h5>
          <ul>
            {defined.map((place) => (
              <li key={`defined:${place.slug}:${place.nodeId}`}>{placeButton(place)}</li>
            ))}
          </ul>
        </>
      ) : null}
      {byNode.size > 0 ? (
        <>
          <h5>{definesIt ? t("sources.linkedFrom") : t("sources.alsoLinkedFrom")}</h5>
          <ul>
            {[...byNode].map(([nodeId, places]) =>
              places.length === 1 ? (
                <li key={`used:${nodeId}`}>{placeButton(places[0] as Place, nodeId)}</li>
              ) : (
                <li key={`used:${nodeId}`}>
                  <details className="appearance-group">
                    <summary>
                      <code>{nodeId}</code>
                      <span className="muted">
                        {" "}
                        {t("sources.onBoards", { count: places.length })}
                      </span>
                    </summary>
                    <ul>
                      {places.map((place) => (
                        <li key={`${place.slug}:${place.edgeId ?? ""}`}>{placeButton(place)}</li>
                      ))}
                    </ul>
                  </details>
                </li>
              ),
            )}
          </ul>
        </>
      ) : null}
    </details>
  );
}

/**
 * Says that the selected element has no flow yet and offers the line to ask a developer for
 * one. When the browser will not copy (a sandboxed frame may refuse), the line is shown
 * selected so the reader can copy it by hand.
 */
function FlowHint({
  label,
  screen,
  refName,
  endpoint,
}: {
  label?: string;
  screen?: string;
  refName: string;
  /** For an endpoint: the board its handler needs, and its route. */
  endpoint?: { shape: HandlerShape; method?: string; path?: string };
}) {
  const prompt = flowPrompt({
    ref: refName,
    ...(label !== undefined ? { label } : {}),
    ...(screen !== undefined ? { screen } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
  });
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const fallback = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (copy === "failed") fallback.current?.select();
  }, [copy]);
  return (
    <div className="flow-hint panel-block">
      <h4 className="panel-section">{t("flowHint.missing")}</h4>
      <p className="flow-hint-explain">
        {t(endpoint !== undefined ? "flowHint.endpointExplain" : "flowHint.explain")}
      </p>
      <button
        type="button"
        className="flow-hint-copy"
        onClick={async () => setCopy((await copyText(prompt)) ? "copied" : "failed")}
      >
        <Icon name="copy" size={14} />
        {t("flowHint.copy")}
      </button>
      <span role="status" className="flow-hint-status">
        {copy === "copied"
          ? t("flowHint.copied")
          : copy === "failed"
            ? t("flowHint.copyFailed")
            : ""}
      </span>
      {copy === "failed" ? (
        <input
          ref={fallback}
          className="flow-hint-text"
          readOnly
          value={prompt}
          aria-label={t("flowHint.text")}
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : null}
    </div>
  );
}

/** An endpoint's guards, each with what it cites; "none found" for an empty list. */
function Guards({
  guards,
  stale,
}: {
  guards: NonNullable<NodeCitations["guards"]>;
  stale: ReadonlySet<string>;
}) {
  return (
    <div className="panel-block guards">
      <h4 className="panel-section">
        {t("sources.guards")}
        {guards.length > 0 ? <span className="count">{guards.length}</span> : null}
      </h4>
      {guards.length === 0 ? (
        <p className="muted">{t("sources.noGuard")}</p>
      ) : (
        <ul className="guard-list">
          {guards.map((guard) => (
            <li key={`${guard.name}:${guard.sources.map((c) => c.id).join(",")}`}>
              <code className="guard-name">{guard.name}</code>
              {guard.sources.length > 0 ? (
                <SourceList sources={guard.sources} stale={stale} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The tables and jobs an endpoint reads, writes or enqueues: the tags in its row, listed as
 * buttons so they are reached with the keyboard too, each with what it cites.
 */
function DataEdges({
  edges,
  atlas,
  currentSlug,
  stale,
  onOpen,
}: {
  edges: DataEdge[];
  atlas: AtlasIndex | null;
  currentSlug: string | null;
  stale: ReadonlySet<string>;
  onOpen?: (place: AtlasPlace) => void;
}) {
  return (
    <div className="panel-block data-edges">
      <h4 className="panel-section">
        {t("sources.dataAccess")}
        <span className="count">{edges.length}</span>
      </h4>
      <ul className="data-edge-list">
        {edges.map((edge) => {
          const defining = atlas ? boardDefiningRef(atlas, edge.toRef) : null;
          return (
            <li key={edge.edgeId} className="data-edge">
              <div className="data-edge-head">
                <span className="data-edge-kind">{t(`sources.tag.${edge.kind}`)}</span>
                <code className="target-ref">{edge.toRef}</code>
                {defining && onOpen && defining.slug !== currentSlug ? (
                  <button type="button" className="secondary" onClick={() => onOpen(defining)}>
                    {t("sources.open")}
                    <Icon name="next" size={14} />
                  </button>
                ) : null}
              </div>
              {edge.manual ? <p className="muted">{t("sources.manual")}</p> : null}
              {edge.sources.length > 0 ? <SourceList sources={edge.sources} stale={stale} /> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * What an endpoint does, without its route: the row's text is `POST /orders  Place an order`,
 * and the prompt names the route apart.
 */
function endpointLabel(node: NodeCitations): string | undefined {
  const route = [node.method, node.path].filter(Boolean).join(" ");
  const label = node.label;
  if (label === undefined || route === "" || !label.startsWith(route)) return label;
  return label.slice(route.length).trim() || undefined;
}

const isOneOf = <T extends string>(list: readonly T[], value: string | undefined): value is T =>
  value !== undefined && (list as readonly string[]).includes(value);

/** What a node is, as its chip says: a role, a participant's category, a message's type... */
function kindLabel(node: NodeCitations): string {
  if (node.kind === "participant" && isOneOf(PARTICIPANT_CATEGORIES, node.category)) {
    return t(`participant.${node.category}`);
  }
  if (node.kind === "message") {
    return t(`message.${isOneOf(MESSAGE_TYPES, node.messageType) ? node.messageType : "sync"}`);
  }
  if (node.operandId !== undefined && isOneOf(FRAGMENT_KINDS, node.fragmentKind)) {
    return t(`fragment.${node.fragmentKind}`);
  }
  return node.role ?? node.kind;
}

/** An operand: its guard, and what its fragment's kind means for a reader who does not code. */
function OperandText({ node }: { node: NodeCitations }) {
  const kind = isOneOf(FRAGMENT_KINDS, node.fragmentKind) ? node.fragmentKind : "opt";
  return (
    <>
      {node.guard ? (
        <p className="action">
          <strong>{t("sequence.guard")}</strong> {node.guard}
        </p>
      ) : null}
      <p className="detail">{t(`fragment.${kind}.explain`)}</p>
    </>
  );
}

/** The title of the board on screen: an element is defined only on its own screen board. */
const screenTitle = (atlas: AtlasIndex | null, slug: string | null): string | undefined =>
  slug === null ? undefined : atlas?.boards.find((b) => b.slug === slug)?.title;

/** One selected node or arrow: what it is, what it cites, and where it leads. */
function NodeSources({
  node,
  atlas,
  currentSlug,
  stale,
  missingFlows,
  onOpen,
  onFocus,
  langs,
}: {
  node: NodeCitations;
  atlas: AtlasIndex | null;
  currentSlug: string | null;
  stale: ReadonlySet<string>;
  missingFlows: ReadonlySet<string>;
  onOpen?: (place: AtlasPlace) => void;
  onFocus?: (id: string) => void;
  langs: TextLangs;
}) {
  const isEdge = node.edgeId !== undefined;
  const isMessage = node.kind === "message";
  // A defining kind (REF_DEFINERS) defines its ref unless it is a copy of a shared layout's
  // element; any other node, and an edge, points at one. A message reaches its ref.
  const target =
    node.toRef ??
    (isMessage ? node.ref : pointsAtRef(node, atlas, currentSlug) ? node.ref : undefined);
  const refName = node.ref ?? node.toRef;
  // An arrow drawn as a numbered tag has no text of its own: it is named by where it starts.
  const title = node.label ?? (isEdge ? node.fromLabel : undefined);
  const screen = screenTitle(atlas, currentSlug);
  return (
    <section className="node-sources">
      <h3 className="node-head">
        {title ? (
          <span className="node-label" lang={langOf(node, "label", langs)}>
            {title}
          </span>
        ) : null}
        <span className="node-meta">
          <span className="node-id">{node.nodeId}</span>
          {node.kind ? <span className="kind">{kindLabel(node)}</span> : null}
        </span>
      </h3>
      {isMessage && node.fromLabel && node.toLabel ? (
        <p className="node-from">
          {t("sequence.fromTo", { from: node.fromLabel, to: node.toLabel })}
        </p>
      ) : isEdge && node.fromLabel && node.label ? (
        <p className="node-from">
          {t("sources.from")} <strong>{node.fromLabel}</strong>
        </p>
      ) : null}
      {node.operandId !== undefined ? <OperandText node={node} /> : null}
      {node.manual ? (
        <p className="grounding grounding-none" title={t("sources.manualTitle")}>
          {t("sources.manual")}
        </p>
      ) : node.grounding ? (
        <p className={`grounding grounding-${node.grounding}`}>{groundingLabel(node.grounding)}</p>
      ) : null}
      {node.column ? (
        <p className="action">
          <strong>{t("sources.column")}</strong> <code>{node.column}</code>
        </p>
      ) : null}
      {node.action ? (
        <p className="action">
          <strong>{t("sources.action")}</strong>{" "}
          <span lang={langOf(node, "action", langs)}>{node.action}</span>
        </p>
      ) : null}
      {node.unresolved ? (
        <p className="unresolved">
          <strong>{t("sources.unresolved")}</strong>{" "}
          <span lang={langOf(node, "unresolved", langs)}>{node.unresolved}</span>
        </p>
      ) : null}
      {node.detail ? (
        <p className="detail" lang={langOf(node, "detail", langs)}>
          {node.detail}
        </p>
      ) : null}
      <TranslationNote node={node} langs={langs} />

      <div className="panel-block">
        <h4 className="panel-section">
          {t("sources.evidence")}
          {node.sources.length > 0 ? <span className="count">{node.sources.length}</span> : null}
        </h4>
        {node.sources.length === 0 ? (
          <p className="muted">{t("sources.noSources")}</p>
        ) : (
          <SourceList sources={node.sources} stale={stale} />
        )}
      </div>

      {node.guards !== undefined ? <Guards guards={node.guards} stale={stale} /> : null}

      {node.dataEdges && node.dataEdges.length > 0 ? (
        <DataEdges
          edges={node.dataEdges}
          atlas={atlas}
          currentSlug={currentSlug}
          stale={stale}
          onOpen={onOpen}
        />
      ) : null}

      {node.priorSources && node.priorSources.length > 0 ? (
        <div className="panel-block">
          <h4 className="panel-section" title={t("sources.recheckTitle")}>
            {t("sources.recheck")}
            <span className="count">{node.priorSources.length}</span>
          </h4>
          <SourceList sources={node.priorSources} stale={NONE_STALE} />
        </div>
      ) : null}

      {target !== undefined ? (
        <Target target={target} atlas={atlas} currentSlug={currentSlug} onOpen={onOpen} />
      ) : null}

      {node.about !== undefined && node.edgeId === undefined && onFocus ? (
        <div className="panel-block">
          <button type="button" className="link" onClick={() => onFocus(node.about as string)}>
            {t("sequence.about", { number: node.aboutNumber ?? "?" })}
            {node.aboutLabel ? `: ${node.aboutLabel}` : ""}
          </button>
        </div>
      ) : null}

      {isMessage && onFocus && node.notesAbout && node.notesAbout.length > 0 ? (
        <div className="panel-block">
          <h4 className="panel-section">
            {t("sequence.notesAbout")}
            <span className="count">{node.notesAbout.length}</span>
          </h4>
          <ul className="guard-list">
            {node.notesAbout.map((note) => (
              <li key={note.nodeId}>
                <button type="button" className="link" onClick={() => onFocus(note.nodeId)}>
                  {note.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {isMessage && onFocus && (node.previousId || node.nextId) ? (
        <div className="panel-block message-steps">
          <button
            type="button"
            className="secondary"
            disabled={!node.previousId}
            onClick={() => node.previousId && onFocus(node.previousId)}
          >
            <Icon name="back" size={14} />
            {t("sequence.previous")}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!node.nextId}
            onClick={() => node.nextId && onFocus(node.nextId)}
          >
            {t("sequence.next")}
            <Icon name="next" size={14} />
          </button>
        </div>
      ) : null}

      {node.kind === "element" &&
      node.edgeId === undefined &&
      node.ref !== undefined &&
      missingFlows.has(node.ref) ? (
        <FlowHint
          key={node.ref}
          refName={node.ref}
          {...(node.label !== undefined ? { label: node.label } : {})}
          {...(screen !== undefined ? { screen } : {})}
        />
      ) : null}

      {node.kind === "endpoint" &&
      node.edgeId === undefined &&
      node.ref !== undefined &&
      missingFlows.has(node.ref) ? (
        <FlowHint
          key={node.ref}
          refName={node.ref}
          endpoint={{
            shape: atlas?.refs.find((r) => r.ref === node.ref)?.flowShape ?? "flow",
            ...(node.method !== undefined ? { method: node.method } : {}),
            ...(node.path !== undefined ? { path: node.path } : {}),
          }}
          {...(endpointLabel(node) !== undefined ? { label: endpointLabel(node) } : {})}
        />
      ) : null}

      {atlas && onOpen && refName !== undefined ? (
        <Appearances
          node={node}
          refName={refName}
          atlas={atlas}
          currentSlug={currentSlug}
          onOpen={onOpen}
        />
      ) : null}
    </section>
  );
}

/**
 * Cited sources of the selected nodes and arrows. Everything is rendered as React text
 * children, so quotes and paths from the scene are never interpreted as HTML.
 */
export function SourcePanel({
  nodes,
  atlas = null,
  currentSlug = null,
  staleSourceIds,
  missingFlows = NO_MISSING,
  onOpen,
  onFocus,
  textLang,
  sourceLang,
}: SourcePanelProps) {
  const langs: TextLangs = { shown: textLang, source: sourceLang };
  const stale = staleSourceIds?.length ? new Set(staleSourceIds) : NO_STALE;
  return (
    <aside className="source-panel" aria-label={t("sources.panel")}>
      <div className="panel-head">
        <h2>{t("sources.title")}</h2>
        {nodes.length > 0 ? (
          <span className="count">{t("sources.selected", { count: nodes.length })}</span>
        ) : null}
      </div>
      {nodes.length === 0 ? (
        <div className="panel-empty">
          <span className="panel-empty-icon" aria-hidden="true">
            <Icon name="cursor" size={20} />
          </span>
          <p>{t("sources.empty")}</p>
        </div>
      ) : (
        nodes.map((node) => (
          <NodeSources
            key={`${node.edgeId ? "edge" : node.operandId ? "operand" : "node"}:${node.nodeId}`}
            node={node}
            atlas={atlas}
            currentSlug={currentSlug}
            stale={stale}
            missingFlows={missingFlows}
            onOpen={onOpen}
            onFocus={onFocus}
            langs={langs}
          />
        ))
      )}
    </aside>
  );
}
