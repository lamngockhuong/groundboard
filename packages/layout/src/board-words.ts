import type { LayoutOrigin, MessageType, NodeKind, ParticipantCategory } from "@groundboard/schema";

/** The edge kinds drawn as a tag in an endpoint's row. */
export type RowTagWord = "reads" | "writes" | "enqueues";

/**
 * Every word layout and render write on a board themselves, rather than take from the board:
 * the guard line, a job's trigger and retry, a message's `(async)`, the status line, the tags of
 * a claim backed by a specification or written by hand, frame names and the legend. One set per
 * language; the board's own text comes from the board or its translation.
 */
export interface BoardWords {
  // Layout: rows of cards and sequence boards.
  /** An endpoint's guard line, from the names of its guards (names from the code, untranslated). */
  guard: (names: readonly string[]) => string;
  /** An endpoint whose handler was read and attaches no guard. */
  noGuard: string;
  /** A row tag: the edge kind and the ref without its namespace. */
  rowTag: (kind: RowTagWord, target: string) => string;
  cron: (schedule: string) => string;
  queue: (name: string) => string;
  event: (name: string) => string;
  manualTrigger: string;
  retry: (attempts: number, backoff: string | undefined) => string;
  timeout: (value: string) => string;
  /** Appended to the text of an async message. */
  asyncSuffix: string;
  /** The caption under a participant's name. */
  participantCaption: Record<ParticipantCategory, string>;

  // Render: title block.
  sourcesNotChecked: string;
  sourcesCheckedAgainstCommit: (commit: string) => string;
  /** `root` says what the files were read from; the caller passes `working tree`. */
  sourcesCheckedAgainstRoot: (root: string) => string;
  figmaSourcesNotChecked: (count: number) => string;
  sourcesNotCheckedMixed: (count: number) => string;
  claimsBackedByCode: (code: number, total: number) => string;

  // Render: tags and frame names.
  specTag: string;
  manualTag: string;
  /** Appended to a frame's name: ` · manual`, ` · spec only`. */
  manualFrame: string;
  specOnlyFrame: string;
  layoutOrigin: Record<LayoutOrigin, string>;
  nodeKind: Record<NodeKind, string>;

  // Render: legend.
  legendTitle: string;
  participantLegend: Record<ParticipantCategory, string>;
  messageLegend: Record<MessageType, string>;
  legendElementAction: string;
  legendElementUnresolved: string;
  legendScreenRef: string;
  legendRefMarker: string;
  legendRowTag: string;
  legendNavigates: string;
  legendNavigatesScreen: string;
  legendTransition: string;
  legendSpecOnly: string;
  legendFigmaReference: string;

  // Render: the caption under a Figma reference image.
  referenceNode: (nodeId: string) => string;
  referenceFetched: (date: string) => string;
  referenceNotRecheckable: string;
  referenceDesignChanged: string;
}

/** The languages the words of a board exist in. */
export const BOARD_WORD_LANGS = ["en", "ja"] as const;
export type BoardWordLang = (typeof BOARD_WORD_LANGS)[number];

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

const en: BoardWords = {
  guard: (names) => `guard: ${names.join(" · ")}`,
  noGuard: "no guard found",
  rowTag: (kind, target) => `${kind} ${target}`,
  cron: (schedule) => `cron ${schedule}`.trim(),
  queue: (name) => `queue: ${name}`,
  event: (name) => `event: ${name}`,
  manualTrigger: "manual",
  retry: (attempts, backoff) => `retry ${attempts}${backoff ? ` (${backoff})` : ""}`,
  timeout: (value) => `timeout ${value}`,
  asyncSuffix: " (async)",
  participantCaption: {
    person: "person",
    system: "system",
    external: "external",
    database: "database",
    queue: "queue",
  },

  sourcesNotChecked: "Sources NOT checked",
  sourcesCheckedAgainstCommit: (commit) => `Sources checked against commit ${commit}`,
  sourcesCheckedAgainstRoot: (root) => `Sources checked against the ${root}`,
  figmaSourcesNotChecked: (count) =>
    `${count} Figma ${plural(count, "source", "sources")} not checked`,
  sourcesNotCheckedMixed: (count) =>
    `${count} ${plural(count, "source", "sources")} not checked (Figma, links, mockups without a file)`,
  claimsBackedByCode: (code, total) => `${code} of ${total} claims backed by code`,

  specTag: "spec",
  manualTag: "manual",
  manualFrame: "manual",
  specOnlyFrame: "spec only",
  layoutOrigin: {
    figma: "from Figma",
    screenshot: "from a screenshot, not re-checkable",
    mockup: "from a client mockup",
    doc: "described in a document, no layout yet",
    code: "inferred from code",
  },
  nodeKind: {
    step: "step",
    state: "state",
    decision: "decision",
    cause: "cause",
    rejected: "rejected option",
    fact: "fact",
    question: "open question",
    note: "note",
    screen: "screen",
    element: "screen element",
    resource: "API resource",
    endpoint: "API endpoint",
    table: "table",
    job: "background job",
    participant: "participant",
  },

  legendTitle: "Legend",
  participantLegend: {
    person: "person",
    system: "system (ours)",
    external: "external service",
    database: "database",
    queue: "queue",
  },
  messageLegend: {
    sync: "call, waits for the answer",
    reply: "reply",
    async: "message, does not wait (async)",
  },
  legendElementAction: "element with a cited handler",
  legendElementUnresolved: "? handler not found",
  legendScreenRef: "screen on another board",
  legendRefMarker: "1 → ref: opens a screen on another board",
  legendRowTag: "reads / writes / enqueues: a table or job on another board",
  legendNavigates: "navigates",
  legendNavigatesScreen: "navigates: opens another screen",
  legendTransition: "transition: another state of the same screen",
  legendSpecOnly: "spec only: a document, Figma, mockup or link; no code yet",
  legendFigmaReference: "Figma reference: boxes and numbers match the wireframe",

  referenceNode: (nodeId) => `Figma reference (node ${nodeId})`,
  referenceFetched: (date) => `fetched ${date}`,
  referenceNotRecheckable: "not re-checkable",
  referenceDesignChanged: "design changed since fetch",
};

const ROW_TAG_JA: Record<RowTagWord, string> = {
  reads: "読取",
  writes: "書込",
  enqueues: "投入",
};

/** What the files were read from, as the caller names it, in Japanese. */
const ROOT_JA: Record<string, string> = { "working tree": "作業ツリー" };

const ja: BoardWords = {
  guard: (names) => `ガード: ${names.join(" · ")}`,
  noGuard: "ガード未検出",
  rowTag: (kind, target) => `${ROW_TAG_JA[kind]} ${target}`,
  cron: (schedule) => `cron ${schedule}`.trim(),
  queue: (name) => `キュー: ${name}`,
  event: (name) => `イベント: ${name}`,
  manualTrigger: "手動",
  retry: (attempts, backoff) => `リトライ ${attempts} 回${backoff ? ` (${backoff})` : ""}`,
  timeout: (value) => `タイムアウト ${value}`,
  asyncSuffix: " (非同期)",
  participantCaption: {
    person: "人",
    system: "システム",
    external: "外部",
    database: "データベース",
    queue: "キュー",
  },

  sourcesNotChecked: "ソース未検証",
  sourcesCheckedAgainstCommit: (commit) => `コミット ${commit} でソースを検証済み`,
  sourcesCheckedAgainstRoot: (root) => `${ROOT_JA[root] ?? root}でソースを検証済み`,
  figmaSourcesNotChecked: (count) => `Figma ソース ${count} 件は未検証`,
  sourcesNotCheckedMixed: (count) =>
    `ソース ${count} 件は未検証 (Figma、リンク、ファイルのないモックアップ)`,
  claimsBackedByCode: (code, total) => `${total} 件中 ${code} 件の記述がコードで裏付け済み`,

  specTag: "仕様",
  manualTag: "手動",
  manualFrame: "手動",
  specOnlyFrame: "仕様のみ",
  layoutOrigin: {
    figma: "Figma から",
    screenshot: "スクリーンショットから、再確認不可",
    mockup: "顧客のモックアップから",
    doc: "文書の記述のみ、レイアウトなし",
    code: "コードから推定",
  },
  nodeKind: {
    step: "ステップ",
    state: "状態",
    decision: "判断",
    cause: "原因",
    rejected: "却下した案",
    fact: "事実",
    question: "未解決の質問",
    note: "メモ",
    screen: "画面",
    element: "画面要素",
    resource: "API リソース",
    endpoint: "API エンドポイント",
    table: "テーブル",
    job: "バックグラウンドジョブ",
    participant: "参加者",
  },

  legendTitle: "凡例",
  participantLegend: {
    person: "人",
    system: "システム (自社)",
    external: "外部サービス",
    database: "データベース",
    queue: "キュー",
  },
  messageLegend: {
    sync: "呼び出し、応答を待つ",
    reply: "応答",
    async: "メッセージ、応答を待たない (非同期)",
  },
  legendElementAction: "ハンドラを引用した要素",
  legendElementUnresolved: "? ハンドラ未検出",
  legendScreenRef: "別ボードの画面",
  legendRefMarker: "1 → ref: 別ボードの画面を開く",
  legendRowTag: "読取 / 書込 / 投入: 別ボードのテーブルまたはジョブ",
  legendNavigates: "画面遷移",
  legendNavigatesScreen: "画面遷移: 別の画面を開く",
  legendTransition: "状態遷移: 同じ画面の別の状態",
  legendSpecOnly: "仕様のみ: 文書、Figma、モックアップ、リンク。コードはまだない",
  legendFigmaReference: "Figma 参照: 枠と番号はワイヤーフレームと一致",

  referenceNode: (nodeId) => `Figma 参照 (ノード ${nodeId})`,
  referenceFetched: (date) => `取得日 ${date}`,
  referenceNotRecheckable: "再確認不可",
  referenceDesignChanged: "取得後にデザイン変更あり",
};

export const BOARD_WORDS: Record<BoardWordLang, BoardWords> = { en, ja };

/**
 * The words for a language: its own when there are any, otherwise English. A region falls back
 * to its language (`ja-JP` → `ja`).
 */
export function boardWordsFor(lang?: string): BoardWords {
  if (lang === undefined) return en;
  const base = lang.split("-")[0] as string;
  return (
    (BOARD_WORDS as Record<string, BoardWords>)[lang] ??
    (BOARD_WORDS as Record<string, BoardWords>)[base] ??
    en
  );
}
