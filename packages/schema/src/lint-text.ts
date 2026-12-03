import type { Board } from "./board.ts";
import { endpointSlug, matchesEndpointSlug } from "./endpoint.ts";
import { lintFigmaSources } from "./figma.ts";
import type { Overlay } from "./overlay.ts";
import { isSequenceBoard } from "./sequence.ts";

/** A test that a text contains one kind of sensitive data: a regular expression or a function. */
type Matcher = { test(text: string): boolean };

/**
 * Patterns that suggest real user data or a local path was copied into a board. Boards are
 * committed, so the text a person or an agent wrote must use placeholders instead.
 * Order matters: a card-length digit run is reported as a card number, not a phone number.
 */
const PATTERNS: ReadonlyArray<[string, Matcher]> = [
  // One local-part character before the `@` is enough to find an address, and a longer run
  // would be rescanned from every start position: quadratic on a long word with no `@`.
  ["an email address", /[A-Za-z0-9._%+-]@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/],
  ["a card number", /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/],
  ["a phone number", /(?<!\d)\+?\d(?:[ .()-]{0,2}\d){8,}(?!\d)/],
  // `/home/<name>` or `/Users/<name>` that starts a path: not a route segment such as
  // `/_authenticated/home/dashboard/`, and not a bare `/home/`.
  ["an absolute local path", /(?<![\w.~/-])\/(?:home|Users)\/[^/\s"']+|(?<![A-Za-z])[A-Za-z]:\\/],
];

const URL_PATTERNS = PATTERNS.filter(([what]) => what !== "an absolute local path");

/**
 * Values that stand for a secret without being one: `<token>`, `***`, `xxx`, `changeme`,
 * `${VAR}`, `$VAR`, `{{ var }}`, or a read of an environment variable.
 */
const SECRET_PLACEHOLDERS: readonly RegExp[] = [
  /^<[^<>]*>$/,
  /^\$\{[^}]*\}$/,
  /^\{\{[^}]*\}\}$/,
  /^\$[A-Za-z_]\w*$/,
  /^[*xX•._-]+$/,
  /^(?:process\.env|import\.meta\.env|os\.environ|os\.getenv|Deno\.env|ENV\[)/,
  /change[_-]?me|placeholder|redacted|example|dummy|your[_-]/i,
];

/**
 * An assignment whose name says secret, password, passwd, token, api key or private key:
 * `password: "..."`, `API_TOKEN=...`, `"client_secret": "..."`.
 */
const ASSIGNED_NAME = /(?<![A-Za-z0-9_])(?=([A-Za-z0-9_]+))\1["']?\s*(?::=|:(?!:)|=(?![=>]))\s*/g;

/** The value of an assignment, read where its name and operator end. */
const ASSIGNED_VALUE = /(["'`])([^"'`\n]*)\1|([^\s"'`,;)}\]]+)/y;

/** The words of a name that holds a secret. */
const SECRET_NAME = /secret|password|passwd|token|api_?key|private_?key/i;

/**
 * Whether an assigned name holds a secret: a word of it does, or it is the `key` of `api-key`
 * or `private-key`.
 */
function isSecretName(text: string, start: number, name: string): boolean {
  if (SECRET_NAME.test(name)) return true;
  return /^key/i.test(name) && /(?:api|private)-$/i.test(text.slice(Math.max(0, start - 8), start));
}

/**
 * Whether the value of such an assignment looks real. A quoted value must have no space (a
 * label is not a secret), at least six characters and a digit or a symbol; a bare value must be
 * a single run of key characters with a letter and a digit, so a variable name, a call such as
 * `getToken()`, a type such as `string` or a member such as `req.body.password` is not one.
 */
function looksLikeSecretValue(quoted: string | undefined, bare: string | undefined): boolean {
  const value = (quoted ?? bare ?? "").trim();
  if (SECRET_PLACEHOLDERS.some((p) => p.test(value))) return false;
  if (quoted !== undefined) {
    return value.length >= 6 && !/\s/.test(value) && /[\d!@#$%^&*+/=~?]/.test(value);
  }
  return /^[A-Za-z0-9+/=_-]{6,}$/.test(value) && /\d/.test(value) && /[A-Za-z]/.test(value);
}

/**
 * Finds a secret assignment in linear time. Each name is matched whole, once, and its value is
 * read only when the name holds a secret: a single pattern that looked for the keyword inside
 * the name, or read the value of every name, would rescan a long identifier after each place
 * the keyword occurs, or a chain such as `a=a=a=...` from each name. An assignment whose value
 * is read is skipped as a whole, as a global match would skip it.
 */
const SECRET_ASSIGNMENT_MATCHER: Matcher = {
  test(text) {
    const names = new RegExp(ASSIGNED_NAME);
    const value = new RegExp(ASSIGNED_VALUE);
    for (let m = names.exec(text); m !== null; m = names.exec(text)) {
      if (!isSecretName(text, m.index, m[1] as string)) continue;
      value.lastIndex = names.lastIndex;
      const v = value.exec(text);
      if (v === null) continue;
      if (looksLikeSecretValue(v[2], v[3])) return true;
      names.lastIndex = value.lastIndex;
    }
    return false;
  },
};

/**
 * Patterns that suggest a secret. Every pattern here and in PATTERNS runs in linear time on
 * long text, and lintBoardText only asks whether one matches, never for the matched text.
 * Order matters: the kinds a vendor prefix identifies come first so the warning names them
 * ("a GitHub token"), and the long token mixing letters and digits comes last, since a GitHub
 * token or a JWT is one too. A token body must hold a digit,
 * so a placeholder such as `ghp_xxxx...` is not reported.
 */
export const CREDENTIAL_PATTERNS: ReadonlyArray<[string, Matcher]> = [
  // A header followed by key material; a bare header line, as in code that parses PEM, is not.
  ["a private key", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:\s|\\n)*[A-Za-z0-9+/=]{16,}/],
  // AWS's documented sample key ends with EXAMPLE.
  [
    "an AWS access key id",
    /(?<![A-Za-z0-9])(?:AKIA|ASIA)(?![A-Z0-9]*EXAMPLE)(?=[A-Z0-9]*\d)[A-Z0-9]{16}(?![A-Za-z0-9])/,
  ],
  [
    "a GitHub token",
    /(?<![A-Za-z0-9_])(?:gh[pousr]_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{30,}|github_pat_(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]{22,})/,
  ],
  ["a Slack token", /(?<![A-Za-z0-9])xox[abposr]-(?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{10,}/],
  ["a Stripe secret key", /(?<![A-Za-z0-9])[rs]k_live_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{16,}/],
  ["a JWT", /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  // The scheme is matched from its last letter: `[a-z][a-z0-9+.-]*` would rescan a long run
  // of letters from every start position, quadratic when no `://` follows.
  ["a URL with a password", /[a-z][0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i],
  ["a password or secret assigned in the text", SECRET_ASSIGNMENT_MATCHER],
  [
    "an access token",
    /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/,
  ],
];

const CREDENTIAL_KINDS = new Set(CREDENTIAL_PATTERNS.map(([what]) => what));

/** The placeholder a warning suggests: a label for personal data, `<redacted>` for a secret. */
function placeholderFor(what: string): string {
  return CREDENTIAL_KINDS.has(what) ? '"<redacted>"' : '"Customer email"';
}

/** Every pattern of real data or a secret that text a person or an agent wrote is checked for. */
const TEXT_PATTERNS: ReadonlyArray<[string, Matcher]> = [...CREDENTIAL_PATTERNS, ...PATTERNS];

/**
 * What kind of real data or secret a text seems to contain ("an email address", "a GitHub
 * token"), the first of `patterns` that matches; undefined when none does. Never the matched text.
 */
export function sensitiveTextKind(
  text: string,
  patterns: ReadonlyArray<[string, Matcher]> = TEXT_PATTERNS,
): string | undefined {
  for (const [what, pattern] of patterns) {
    if (pattern.test(text)) return what;
  }
  return undefined;
}

/** Extensions of files that hold prose rather than code. */
const DOCUMENT_EXTENSIONS = /\.(?:md|mdx|txt|rst|adoc)$/i;

/** Whether a code source's path points at a document: a prose extension or a `docs/` directory. */
export function looksLikeDocument(path: string): boolean {
  return DOCUMENT_EXTENSIONS.test(path) || /(?:^|[/\\])docs[/\\]/.test(path);
}

/** The path and query of a URL, percent-decoded, so an address hidden as `%40` is still seen. */
function decodedUrlText(value: string): string {
  try {
    const url = new URL(value);
    const text = `${url.pathname} ${url.search} ${url.hash}`;
    try {
      return decodeURIComponent(text.replace(/\+/g, " "));
    } catch {
      return text;
    }
  } catch {
    return value;
  }
}

/**
 * Warnings (not errors) for text that looks like an email, a phone number, a card number, an
 * absolute local path or a secret (a private key, a vendor token, a JWT, a URL with a password,
 * a password assigned in code): in node labels, details, actions and `unresolved`, edge labels and details, source
 * quotes, link titles and URLs, and mockup labels. Also warns when a code source cites a
 * document, which would count a requirement as code, and when an element cites a layer of
 * another Figma file than its screen's frame, and when an edge repeats an earlier one.
 */
export function lintBoardText(board: Board): string[] {
  const warnings: string[] = [];
  const check = (
    path: string,
    text: string | undefined,
    patterns: ReadonlyArray<[string, Matcher]> = TEXT_PATTERNS,
  ) => {
    if (text === undefined) return;
    const what = sensitiveTextKind(text, patterns);
    if (what !== undefined) {
      warnings.push(
        `${path} looks like it contains ${what}; boards are committed, so replace real data with a placeholder such as ${placeholderFor(what)}`,
      );
    }
  };
  board.nodes.forEach((node, i) => {
    check(`nodes[${i}].label`, node.label);
    check(`nodes[${i}].detail`, node.detail);
    check(`nodes[${i}].action`, node.action);
    check(`nodes[${i}].unresolved`, node.unresolved);
    check(`nodes[${i}].path`, node.path, [...CREDENTIAL_PATTERNS, ...URL_PATTERNS]);
    node.guards?.forEach((guard, j) => {
      check(`nodes[${i}].guards[${j}].name`, guard.name);
    });
    check(`nodes[${i}].trigger.schedule`, node.trigger?.schedule);
    check(`nodes[${i}].trigger.queue`, node.trigger?.queue);
    check(`nodes[${i}].trigger.event`, node.trigger?.event);
    node.columns?.forEach((column, j) => {
      const at = `nodes[${i}].columns[${j}]`;
      check(`${at}.name`, column.name);
      check(`${at}.type`, column.type);
      check(`${at}.default`, column.default);
      check(`${at}.note`, column.note);
    });
  });
  board.fragments?.forEach((fragment, i) => {
    check(`fragments[${i}].label`, fragment.label);
    fragment.operands.forEach((operand, j) => {
      check(`fragments[${i}].operands[${j}].guard`, operand.guard);
    });
  });
  warnings.push(...lintEndpointRefs(board));
  board.edges.forEach((edge, i) => {
    check(`edges[${i}].label`, edge.label);
    check(`edges[${i}].detail`, edge.detail);
  });
  board.sources.forEach((source, i) => {
    const at = `sources[${i}]`;
    switch (source.kind) {
      case "code":
        check(`${at}.quote`, source.quote);
        if (looksLikeDocument(source.path)) {
          warnings.push(
            `${at}.path cites a document as code (${source.path}); use kind "doc" so it counts as a specification, not as code`,
          );
        }
        break;
      case "doc":
        check(`${at}.quote`, source.quote);
        break;
      case "link":
        check(`${at}.title`, source.title);
        check(`${at}.quote`, source.quote);
        // A URL path such as `/home/` is not a local path; check the other patterns only.
        check(`${at}.url`, source.url, CREDENTIAL_PATTERNS);
        check(`${at}.url`, decodedUrlText(source.url), URL_PATTERNS);
        break;
      case "mockup":
        check(`${at}.label`, source.label);
        break;
      case "figma":
        break;
      default: {
        const unknown: never = source;
        throw new Error(`unknown source kind ${JSON.stringify(unknown)}`);
      }
    }
  });
  warnings.push(...lintFigmaSources(board));
  warnings.push(...lintDuplicateEdges(board));
  if (board.direction !== undefined && isSequenceBoard(board)) {
    warnings.push(
      "direction is ignored on a sequence board: its participants are columns and its messages rows",
    );
  }
  return warnings;
}

/**
 * Warnings for edges that repeat an earlier edge: the same `from`, the same `to` or `toRef`, the
 * same kind and the same label. They draw as parallel arrows that say nothing more than one
 * arrow would; one edge whose `sourceIds` lists every call says the same.
 *
 * Messages of a sequence board are rows, never parallel arrows, and the same call sent again
 * later, or in another operand, is a second call. A message is reported only when the message
 * just before it is the same: same `from`, `to`, label, `messageType` and `operandId`.
 */
export function lintDuplicateEdges(board: Pick<Board, "edges">): string[] {
  const warnings: string[] = [];
  const first = new Map<string, number>();
  let previous: { index: number; key: string } | undefined;
  board.edges.forEach((edge, i) => {
    if (edge.kind === "message") {
      const key = JSON.stringify([
        edge.from,
        edge.to ?? null,
        edge.toRef ?? null,
        edge.label ?? "",
        edge.messageType ?? "sync",
        edge.operandId ?? null,
      ]);
      if (previous !== undefined && previous.key === key) {
        const same = board.edges[previous.index] as (typeof board.edges)[number];
        warnings.push(
          `edges[${i}] (\`${edge.id}\`) repeats edges[${previous.index}] (\`${same.id}\`): the same message sent twice in a row in the same operand; remove one, or say in its label what differs`,
        );
      }
      previous = { index: i, key };
      return;
    }
    const target = edge.to !== undefined ? `to ${edge.to}` : `toRef ${edge.toRef}`;
    const key = JSON.stringify([edge.from, target, edge.kind, edge.label ?? ""]);
    const earlier = first.get(key);
    if (earlier === undefined) {
      first.set(key, i);
      return;
    }
    const same = board.edges[earlier] as (typeof board.edges)[number];
    warnings.push(
      `edges[${i}] (\`${edge.id}\`) repeats edges[${earlier}] (\`${same.id}\`): same from \`${edge.from}\`, ${target}, kind and label; merge them into one edge whose sourceIds lists the sources of both`,
    );
  });
  return warnings;
}

/**
 * Warnings for the text of an overlay's notes that looks like an email, a phone or card number,
 * an absolute local path or a secret. Overlays are committed beside their boards.
 */
export function lintOverlayText(overlay: Overlay): string[] {
  const warnings: string[] = [];
  overlay.notes.forEach((note, i) => {
    if (note.text === undefined) return;
    const what = sensitiveTextKind(note.text);
    if (what !== undefined) {
      warnings.push(
        `notes[${i}].text looks like it contains ${what}; overlays are committed, so replace real data with a placeholder`,
      );
    }
  });
  return warnings;
}

/**
 * Warnings for an endpoint whose ref is not the one its method and path give (`endpointSlug`),
 * nor that one with a `-2`, `-3`... suffix: skills name endpoints that way, and a ref written
 * otherwise is hard to point at from a screen.
 */
export function lintEndpointRefs(board: Pick<Board, "nodes">): string[] {
  const warnings: string[] = [];
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  board.nodes.forEach((node, i) => {
    if (node.kind !== "endpoint" || node.ref === undefined) return;
    if (node.method === undefined || node.path === undefined) return;
    const parent = node.parentId === undefined ? undefined : byId.get(node.parentId);
    if (parent?.kind !== "resource" || parent.ref === undefined) return;
    if (!node.ref.startsWith(`${parent.ref}/`)) return;
    const resource = parent.ref.slice("api:".length);
    const expected = endpointSlug(node.method, node.path, resource, parent.pathPrefix);
    const slug = node.ref.slice(parent.ref.length + 1);
    if (expected !== null && !matchesEndpointSlug(slug, expected)) {
      warnings.push(
        `nodes[${i}].ref \`${node.ref}\` differs from \`${parent.ref}/${expected}\`, the ref its method and path give`,
      );
    }
  });
  return warnings;
}
