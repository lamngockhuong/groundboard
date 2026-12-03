/** Size limits that keep layout and rendering bounded for any input, including untrusted HTTP input. */
export const LIMITS = {
  nodes: 500,
  edges: 1000,
  groups: 50,
  sources: 1000,
  sourceIdsPerNode: 50,
  /** label, detail, quote */
  longText: 2000,
  /** title, question, path, group label */
  shortText: 300,
  /**
   * Every id: node, edge, group, fragment, operand, source and overlay key. An edge id often joins
   * the ids of its two ends, each up to a 60-character ref slug, so 64 was too short.
   */
  id: 128,
  groupDepth: 4,
  /** element nesting under a screen */
  elementDepth: 8,
  /** tags on a board, and the length of one */
  tags: 10,
  tag: 40,
  /** layouts one screen is drawn in */
  layoutsPerScreen: 5,
  /** fragments of a sequence board, operands of one fragment, and how deep they nest */
  fragments: 100,
  operandsPerFragment: 8,
  fragmentDepth: 4,
  /** guards of one endpoint */
  guardsPerEndpoint: 8,
  /** columns of one table */
  columns: 200,
  /** notes in a layout overlay, and the overlay file's size in bytes */
  overlayNotes: 500,
  overlayBytes: 1024 * 1024,
  /** a translation file's size in bytes: a 500-node board whose details are 2000 characters */
  translationBytes: 2 * 1024 * 1024,
  /**
   * translations drawn for one board: each is laid out and rendered on the server's main thread,
   * outside the worker's time limit
   */
  translationsPerBoard: 8,
  /** points of one drawn note (a line, an arrow or a freehand stroke) */
  notePoints: 5000,
} as const;

export const SCHEMA_VERSION = 1;
