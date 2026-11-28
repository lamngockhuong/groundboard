import type * as z from "zod";
import {
  BoardShape,
  CodeSourceSchema,
  ColumnSchema,
  DocSourceSchema,
  EdgeSchema,
  FigmaSourceSchema,
  FragmentSchema,
  GroupSchema,
  GuardSchema,
  HandlerSchema,
  LinkSourceSchema,
  MockupSourceSchema,
  NodeSchema,
  OperandSchema,
  RepoSchema,
  RetrySchema,
  TriggerSchema,
} from "./board.ts";

/**
 * A board is parsed with plain objects, which drop every field they do not declare without a
 * word: a field written for a newer groundboard, or one an agent guessed, silently vanishes.
 * These warnings name each such field before it is dropped. They are warnings, not errors, so a
 * board written for a newer version still opens on an older one.
 */

const keysOf = (schema: z.ZodObject) => new Set(Object.keys(schema.shape));

/** `$schema` points an editor at the JSON Schema; it is not part of the board, but it is expected. */
const BOARD_KEYS = new Set([...keysOf(BoardShape), "$schema"]);
const NODE_KEYS = keysOf(NodeSchema);
const EDGE_KEYS = keysOf(EdgeSchema);
const GROUP_KEYS = keysOf(GroupSchema);
const FRAGMENT_KEYS = keysOf(FragmentSchema);
const OPERAND_KEYS = keysOf(OperandSchema);
const REPO_KEYS = keysOf(RepoSchema);
const GUARD_KEYS = keysOf(GuardSchema);
const HANDLER_KEYS = keysOf(HandlerSchema);
const COLUMN_KEYS = keysOf(ColumnSchema);
const TRIGGER_KEYS = keysOf(TriggerSchema);
const RETRY_KEYS = keysOf(RetrySchema);
const SOURCE_KEYS: Record<string, Set<string>> = {
  code: keysOf(CodeSourceSchema),
  figma: keysOf(FigmaSourceSchema),
  doc: keysOf(DocSourceSchema),
  link: keysOf(LinkSourceSchema),
  mockup: keysOf(MockupSourceSchema),
};

/** How many paths a grouped warning lists before it says how many more there are. */
const LISTED_PATHS = 3;

type Found = { pattern: string; field: string; paths: string[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Warnings for every field of a board that its schema does not declare, at the top level and in
 * its nodes, edges, groups, fragments, operands, sources, guards, handlers, columns, triggers and
 * retries. A field repeated on many items of one list gives one warning that counts them. Values
 * that are not objects are left to the schema's own errors.
 */
export function lintUnknownFields(input: unknown): string[] {
  if (!isObject(input)) return [];
  const found = new Map<string, Found>();
  const visit = (
    value: unknown,
    keys: Set<string>,
    path: string,
    pattern: string,
  ): Record<string, unknown> | undefined => {
    if (!isObject(value)) return undefined;
    for (const field of Object.keys(value)) {
      if (keys.has(field)) continue;
      const key = `${pattern}\0${field}`;
      const entry = found.get(key) ?? { pattern, field, paths: [] };
      entry.paths.push(path === "" ? field : `${path}.${field}`);
      found.set(key, entry);
    }
    return value;
  };
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

  const board = visit(input, BOARD_KEYS, "", "") as Record<string, unknown>;
  visit(board.repo, REPO_KEYS, "repo", "repo");
  list(board.groups).forEach((group, i) => {
    visit(group, GROUP_KEYS, `groups[${i}]`, "groups[]");
  });
  list(board.nodes).forEach((value, i) => {
    const at = `nodes[${i}]`;
    const node = visit(value, NODE_KEYS, at, "nodes[]");
    if (node === undefined) return;
    list(node.guards).forEach((guard, j) => {
      visit(guard, GUARD_KEYS, `${at}.guards[${j}]`, "nodes[].guards[]");
    });
    visit(node.handler, HANDLER_KEYS, `${at}.handler`, "nodes[].handler");
    list(node.columns).forEach((column, j) => {
      visit(column, COLUMN_KEYS, `${at}.columns[${j}]`, "nodes[].columns[]");
    });
    visit(node.trigger, TRIGGER_KEYS, `${at}.trigger`, "nodes[].trigger");
    visit(node.retry, RETRY_KEYS, `${at}.retry`, "nodes[].retry");
  });
  list(board.edges).forEach((edge, i) => {
    visit(edge, EDGE_KEYS, `edges[${i}]`, "edges[]");
  });
  list(board.fragments).forEach((value, i) => {
    const at = `fragments[${i}]`;
    const fragment = visit(value, FRAGMENT_KEYS, at, "fragments[]");
    list(fragment?.operands).forEach((operand, j) => {
      visit(operand, OPERAND_KEYS, `${at}.operands[${j}]`, "fragments[].operands[]");
    });
  });
  list(board.sources).forEach((source, i) => {
    if (!isObject(source)) return;
    // An omitted kind is a code source; an unknown kind is the schema's error, not a field's.
    const keys = SOURCE_KEYS[source.kind === undefined ? "code" : String(source.kind)];
    if (keys !== undefined) visit(source, keys, `sources[${i}]`, "sources[]");
  });

  const advice = "is not a board field and was dropped; see get_board_schema";
  return [...found.values()].map(({ pattern, field, paths }) => {
    if (paths.length === 1) return `${paths[0]} ${advice}`;
    const listed = paths.slice(0, LISTED_PATHS).join(", ");
    const more = paths.length > LISTED_PATHS ? `, and ${paths.length - LISTED_PATHS} more` : "";
    return `\`${field}\` on ${paths.length} ${pattern} (${listed}${more}) ${advice}`;
  });
}
