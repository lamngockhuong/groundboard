import type { Board, BoardEdge, BoardNode } from "@groundboard/schema";
import type { BoardWords } from "./board-words.ts";
import {
  cardRowTextWidth,
  endpointGuardText,
  endpointRowText,
  INFO_PREFIX,
  retryRowText,
  rowTagText,
  TAG_TEXT_PAD_X,
  triggerRowText,
} from "./card.ts";
import { measureText, type TextSize, wrapText } from "./measure.ts";
import { markerLineText } from "./ref-markers.ts";
import { MIN_CAPTION_WIDTH } from "./references.ts";
import {
  FRAGMENT_HEADER_GAP,
  FRAGMENT_MESSAGE_PAD,
  fragmentLabelText,
  MESSAGE_ANCHOR_GAP,
  MESSAGE_LABEL_PAD,
  messageText,
  guardText as operandGuardText,
  PARTICIPANT_CAPTION_GAP,
  participantTextWidth,
} from "./sequence.ts";
import { edgeLabelText, FONT_SIZE, MAX_TEXT_WIDTH, SMALL_FONT_SIZE, shapeRoom } from "./text.ts";
import type {
  LaidOutBoard,
  LaidOutEdge,
  LaidOutNode,
  LaidOutRefMarker,
  LaidOutSequenceFragment,
  LaidOutText,
} from "./types.ts";
import { elementText, WIRE_CONTAINER_PADDING, wireTextRoom } from "./wireframe.ts";

/**
 * A block of text that needs more room than the box laid out for its source text: the
 * translation is drawn as it is, spilling over, and counted here.
 */
export interface TextOverflow {
  /** The node, edge, group, fragment, operand or screen the text belongs to. */
  id: string;
  /** Which text of it: `label`, `guard`, `tag`, `caption`, `line`, or a participant's `category`. */
  part: string;
  /**
   * The key a translation names the text by (`nodes.<id>.label`, `operands.<id>.guard`), when
   * the text is the board's own. A row tag, a guard row, a reference caption or a participant's
   * category is a fixed word of the board's dictionary and has none.
   */
  key?: string;
  needed: TextSize;
  room: TextSize;
}

export interface RelabelInput {
  /** The board as laid out, its overlay applied. */
  laidOut: LaidOutBoard;
  /** The board it was laid out from. */
  source: Board;
  /** The same board with its text translated: same ids, same structure. */
  translated: Board;
  /** The words of the translation's language. */
  words: BoardWords;
  /** Captions of reference images by screen id, in the translation's language. */
  referenceCaptions?: ReadonlyMap<string, string>;
}

const round = (n: number) => Math.round(n * 100) / 100;
/** A text this much bigger than its room is not counted as spilling: rounding. */
const SLACK = 0.5;
/**
 * Whether a measured width runs past a room. `measureText` rounds a width up while `wrapText`
 * fits a line to the exact room, so text wrapped to a room of 67.2 px measures 68: the room is
 * rounded up the same way.
 */
const wider = (width: number, room: number) => width > Math.ceil(room) + SLACK;
/** Narrowest a ref marker's label is wrapped at to leave room for its ref: below, it breaks per letter. */
const MIN_MARKER_LABEL_WIDTH = 40;

/**
 * Puts the text of a translation into a board laid out for its source text. Every box, group,
 * frame and arrow keeps its position and size; only text changes, wrapped to the room its box
 * leaves, and positioned as layout positions it (centred or from the left). A text whose source
 * and words are unchanged keeps its laid-out block exactly, so a translation equal to its source
 * in English gives back the same layout. Text that needs more room than it has is drawn
 * spilling over and listed in `overflow`; nothing is shrunk or cut.
 */
export function relabelLayout(input: RelabelInput): {
  laidOut: LaidOutBoard;
  overflow: TextOverflow[];
} {
  const { laidOut, source, translated, words } = input;
  const overflow: TextOverflow[] = [];
  const spill = (id: string, part: string, needed: TextSize, room: TextSize, key?: string) => {
    if (wider(needed.width, room.width) || needed.height > room.height + SLACK) {
      overflow.push({
        id,
        part,
        ...(key !== undefined ? { key } : {}),
        needed: { width: round(needed.width), height: round(needed.height) },
        room: { width: round(Math.max(0, room.width)), height: round(Math.max(0, room.height)) },
      });
    }
  };

  const before = {
    nodes: new Map(source.nodes.map((n) => [n.id, n])),
    edges: new Map(source.edges.map((e) => [e.id, e])),
  };
  const after = {
    nodes: new Map(translated.nodes.map((n) => [n.id, n])),
    edges: new Map(translated.edges.map((e) => [e.id, e])),
  };

  // Every line of a frame's ref marker list starts at the list's left edge, and the layout
  // leaves the list as wide as its widest line: that is the room of each line.
  const listRight = new Map<string, number>();
  for (const edge of laidOut.edges) {
    const line = edge.marker?.line;
    if (edge.marker === undefined || line === undefined) continue;
    const right = line.x + line.width;
    listRight.set(
      edge.marker.screenId,
      Math.max(listRight.get(edge.marker.screenId) ?? right, right),
    );
  }

  const nodes = laidOut.nodes.map((node) => relabelNode(node));
  const edges = laidOut.edges.map((edge) => relabelEdge(edge));

  const groupsBefore = new Map(source.groups.map((g) => [g.id, g.label]));
  const groupsAfter = new Map(translated.groups.map((g) => [g.id, g.label]));
  const groups = laidOut.groups.map((group) => {
    const label = groupsAfter.get(group.id);
    if (label === undefined || label === groupsBefore.get(group.id)) return group;
    // Render wraps a group's label to the group's width; it may only grow downwards.
    const wrapAt = Math.max(40, group.width - 24);
    const old = measureText(wrapText(group.label, wrapAt, SMALL_FONT_SIZE), SMALL_FONT_SIZE);
    const now = measureText(wrapText(label, wrapAt, SMALL_FONT_SIZE), SMALL_FONT_SIZE);
    spill(
      group.id,
      "label",
      now,
      { width: wrapAt, height: old.height },
      `groups.${group.id}.label`,
    );
    return { ...group, label };
  });

  const out: LaidOutBoard = { ...laidOut, nodes, edges, groups };
  if (laidOut.sequence !== undefined) {
    out.sequence = {
      ...laidOut.sequence,
      fragments: laidOut.sequence.fragments.map((f) => relabelFragment(f)),
    };
  }
  if (laidOut.references !== undefined && input.referenceCaptions !== undefined) {
    const captions = input.referenceCaptions;
    out.references = laidOut.references.map((reference) => {
      const raw = captions.get(reference.screenId);
      if (raw === undefined) return reference;
      const wrapAt = Math.max(reference.image.width, MIN_CAPTION_WIDTH);
      const caption = retext(reference.caption, wrapText(raw, wrapAt, SMALL_FONT_SIZE), "left");
      if (caption === reference.caption) return reference;
      spill(reference.screenId, "caption", caption, {
        width: wrapAt,
        height: reference.caption.height,
      });
      return { ...reference, caption };
    });
  }
  return { laidOut: out, overflow };

  function relabelNode(node: LaidOutNode): LaidOutNode {
    if (node.kind === "column") return node;
    if (node.kind === "row") return relabelInfoRow(node);
    if (node.kind === "participant") return relabelParticipant(node);
    if (node.shape === "frame" || node.shape === "chip") return node;
    const was = before.nodes.get(node.id);
    const now = after.nodes.get(node.id);
    if (was === undefined || now === undefined) return node;
    if (node.shape === "wire") {
      return node.kind === "element" ? relabelElement(node, was, now) : relabelRow(node, was, now);
    }
    if (was.label === now.label) return node;
    const room = shapeRoom(node.shape, node);
    const text = wrapText(now.label, Math.max(1, Math.min(MAX_TEXT_WIDTH, room.width)), FONT_SIZE);
    const size = measureText(text, FONT_SIZE);
    spill(node.id, "label", size, room, `nodes.${node.id}.label`);
    return { ...node, text, textWidth: size.width, textHeight: size.height };
  }

  /** An element of a screen's wireframe: a caption at the top, or a label in its box. */
  function relabelElement(node: LaidOutNode, was: BoardNode, now: BoardNode): LaidOutNode {
    if (was.label === now.label) return node;
    if (node.fontSize === SMALL_FONT_SIZE) {
      // An element with children: its caption sits at its top, over its children.
      const inner = Math.max(0, node.width - 2 * WIRE_CONTAINER_PADDING);
      const text = elementText(now, inner, SMALL_FONT_SIZE);
      const size = measureText(text, SMALL_FONT_SIZE);
      spill(
        node.id,
        "label",
        size,
        { width: inner, height: node.textHeight },
        `nodes.${node.id}.label`,
      );
      return { ...node, text, textWidth: size.width, textHeight: size.height };
    }
    const room = wireTextRoom(node.role ?? "container", node.width);
    const text = elementText(now, room.limit);
    const size = measureText(text, FONT_SIZE);
    spill(
      node.id,
      "label",
      size,
      { width: room.limit, height: node.height - 2 * room.padY },
      `nodes.${node.id}.label`,
    );
    const out: LaidOutNode = { ...node, text, textWidth: size.width, textHeight: size.height };
    if (room.centred) out.textX = round(node.x + (node.width - size.width) / 2);
    out.textY = round(node.y + (node.height - size.height) / 2);
    return out;
  }

  /** An endpoint's row in its resource's card: route and label, guard line, tags. */
  function relabelRow(node: LaidOutNode, was: BoardNode, now: BoardNode): LaidOutNode {
    const wrapAt = cardRowTextWidth(node.width);
    let out = node;
    const text = endpointRowText(now);
    if (text !== endpointRowText(was)) {
      const wrapped = wrapText(text, wrapAt, FONT_SIZE);
      const size = measureText(wrapped, FONT_SIZE);
      spill(
        node.id,
        "label",
        size,
        { width: wrapAt, height: node.textHeight },
        `nodes.${node.id}.label`,
      );
      out = { ...out, text: wrapped, textWidth: size.width, textHeight: size.height };
    }
    const parts = node.rowParts;
    if (parts === undefined) return out;
    let guard = parts.guard;
    const guardText = endpointGuardText(now, words);
    if (guard !== undefined && guardText !== undefined) {
      const next = retext(guard, wrapText(guardText.text, wrapAt, SMALL_FONT_SIZE), "left");
      if (next !== guard) spill(node.id, "guard", next, { width: wrapAt, height: guard.height });
      guard = { ...next, empty: guard.empty };
    }
    const tags = parts.tags.map((tag) => {
      const text = rowTagText(tag.kind, tag.ref, words);
      if (text === tag.text) return tag;
      const size = measureText(text, SMALL_FONT_SIZE);
      spill(tag.edgeId, "tag", size, {
        width: tag.width - 2 * TAG_TEXT_PAD_X,
        height: tag.textHeight,
      });
      return { ...tag, text, textWidth: size.width, textHeight: size.height };
    });
    return { ...out, rowParts: { ...(guard ? { guard } : {}), tags } };
  }

  /** A job's trigger or retry row: words only. */
  function relabelInfoRow(node: LaidOutNode): LaidOutNode {
    if (!node.id.startsWith(INFO_PREFIX)) return node;
    const [jobId, part] = node.id.slice(INFO_PREFIX.length).split("/") as [string, string];
    const job = before.nodes.get(jobId);
    if (job === undefined) return node;
    const raw =
      part === "trigger"
        ? job.trigger && triggerRowText(job.trigger, words)
        : retryRowText(job, words);
    if (!raw) return node;
    const wrapAt = cardRowTextWidth(node.width);
    const text = wrapText(raw, wrapAt, FONT_SIZE);
    if (text === node.text) return node;
    const size = measureText(text, FONT_SIZE);
    spill(
      node.id,
      "label",
      size,
      { width: wrapAt, height: node.textHeight },
      `nodes.${node.id}.label`,
    );
    return { ...node, text, textWidth: size.width, textHeight: size.height };
  }

  /** A participant's box: its label, and its category under it, both centred. */
  function relabelParticipant(node: LaidOutNode): LaidOutNode {
    const was = before.nodes.get(node.id);
    const now = after.nodes.get(node.id);
    if (was === undefined || now === undefined) return node;
    const room = participantTextWidth(node.width, node.category);
    let out = node;
    if (was.label !== now.label) {
      const text = wrapText(now.label, Math.max(1, Math.min(MAX_TEXT_WIDTH, room)), FONT_SIZE);
      const size = measureText(text, FONT_SIZE);
      const centre = (node.textX ?? node.x) + node.textWidth / 2;
      out = {
        ...out,
        text,
        textWidth: size.width,
        textHeight: size.height,
        textX: round(centre - size.width / 2),
      };
    }
    if (node.caption !== undefined && node.category !== undefined) {
      const caption = words.participantCaption[node.category];
      // From where the layout put it, moved by what the label's height changed: placing it again
      // from the rounded label would round twice and could move it by a hundredth.
      const y = round(node.caption.y + (out.textHeight - node.textHeight));
      if (caption !== node.caption.text || y !== node.caption.y) {
        const size = measureText(caption, SMALL_FONT_SIZE);
        const centre = node.caption.x + node.caption.width / 2;
        out = {
          ...out,
          caption: {
            ...node.caption,
            text: caption,
            x: round(centre - size.width / 2),
            y,
            width: size.width,
            height: size.height,
          },
        };
      }
    }
    if (out !== node) {
      const top = (node.textY ?? node.y) - node.y;
      const height =
        out.textHeight + (out.caption ? PARTICIPANT_CAPTION_GAP + out.caption.height : 0);
      const roomHeight = node.height - 2 * top;
      spill(
        node.id,
        "label",
        { width: out.textWidth, height },
        { width: room, height: roomHeight },
        `nodes.${node.id}.label`,
      );
      // The caption is a fixed word of the board's dictionary, not text of the translation: it
      // is small and may use the box's padding, so only one wider than the box itself spills.
      if (out.caption !== undefined) {
        spill(node.id, "category", out.caption, { width: node.width, height: out.caption.height });
      }
    }
    return out;
  }

  function relabelEdge(edge: LaidOutEdge): LaidOutEdge {
    const was = before.edges.get(edge.id);
    const now = after.edges.get(edge.id);
    if (was === undefined || now === undefined) return edge;
    if (edge.marker !== undefined) {
      if (was.label === now.label) return edge;
      const marker = relabelMarker(edge, edge.marker, now);
      return marker === edge.marker ? edge : { ...edge, marker };
    }
    if (edge.label === undefined) return edge;
    if (edge.kind === "message") return relabelMessage(edge, now);
    if (was.label === now.label || now.label === undefined) return edge;
    const label = retext(edge.label, edgeLabelText(now.label), "centre");
    spill(edge.id, "label", label, edge.label, `edges.${edge.id}.label`);
    return { ...edge, label };
  }

  /**
   * A message's label: above its arrow, centred between its participants. Its room is the space
   * the layout left between the two lifelines (for a message to itself, up to the next lifeline),
   * never less than its source block, and the translation wraps to that room rather than to the
   * width the layout wraps a source label at.
   */
  function relabelMessage(edge: LaidOutEdge, now: BoardEdge): LaidOutEdge {
    const label = edge.label as NonNullable<LaidOutEdge["label"]>;
    const number = edge.number ?? 0;
    if (messageText(number, now, words) === label.text) return edge;
    const [a, b] = edge.points as [readonly [number, number], readonly [number, number]];
    const selfLoop = edge.from === edge.to;
    const room = Math.max(
      selfLoop ? selfLoopRight(edge, now) - label.x : Math.abs(b[0] - a[0]) - 2 * MESSAGE_LABEL_PAD,
      label.width,
    );
    const text = messageText(number, now, words, Math.max(1, Math.floor(room)));
    const size = measureText(text, SMALL_FONT_SIZE);
    const bottom = label.y + label.height;
    const next = {
      ...label,
      text,
      width: size.width,
      height: size.height,
      x: selfLoop ? label.x : round((a[0] + b[0]) / 2 - size.width / 2),
      y: round(bottom - size.height),
    };
    spill(edge.id, "label", size, { width: room, height: label.height }, `edges.${edge.id}.label`);
    return { ...edge, label: next };
  }

  /**
   * How far right the label of a message to itself may reach: up to the next lifeline, inside the
   * innermost frame around it, and short of the line to a node about it, whose start the layout
   * placed after the source label. In the last column, no further than its source label.
   */
  function selfLoopRight(edge: LaidOutEdge, now: BoardEdge): number {
    const label = edge.label as NonNullable<LaidOutEdge["label"]>;
    const lifelines = laidOut.sequence?.lifelines ?? [];
    const column = lifelines.findIndex((l) => l.participantId === edge.from);
    const next = column < 0 ? undefined : lifelines[column + 1];
    if (next === undefined) return label.x + label.width;
    let right = next.x - MESSAGE_LABEL_PAD;
    const owner =
      now.operandId === undefined
        ? undefined
        : source.fragments?.find((f) => f.operands.some((o) => o.id === now.operandId));
    const frame = laidOut.sequence?.fragments.find((f) => f.id === owner?.id);
    if (frame !== undefined) right = Math.min(right, frame.x + frame.width - FRAGMENT_MESSAGE_PAD);
    for (const anchor of laidOut.sequence?.anchors ?? []) {
      const start = anchor.points[0];
      if (anchor.edgeId === edge.id && start !== undefined) {
        right = Math.min(right, start[0] - MESSAGE_ANCHOR_GAP);
      }
    }
    return right;
  }

  /**
   * The list line of a ref marker: its number, its label, and the ref it opens. Its room is the
   * width of its frame's whole list. When the label wrapped as an arrow label is leaves the ref
   * past the list's right edge, or takes more lines than its source, it wraps again to the list
   * (see `fitMarkerLine`).
   */
  function relabelMarker(
    edge: LaidOutEdge,
    marker: LaidOutRefMarker,
    now: BoardEdge,
  ): LaidOutRefMarker {
    const toRef = edge.toRef as string;
    const right = listRight.get(marker.screenId) ?? marker.line.x + marker.line.width;
    const room = Math.max(right - marker.line.x, marker.line.width);
    let content = markerLineText(marker.number, now.label, toRef);
    const wrapped = measureText(content, SMALL_FONT_SIZE);
    if (now.label && (wider(wrapped.width, room) || wrapped.height > marker.line.height)) {
      const again = fitMarkerLine(marker.number, now.label, toRef, room);
      if (
        wider(wrapped.width, room) ||
        measureText(again, SMALL_FONT_SIZE).height < wrapped.height
      ) {
        content = again;
      }
    }
    const line = retext(marker.line, content, "left");
    if (line === marker.line) return marker;
    spill(
      edge.id,
      "line",
      line,
      { width: room, height: marker.line.height },
      `edges.${edge.id}.label`,
    );
    return { ...marker, line };
  }

  /**
   * A fragment's header row (its tag, its label, and the guard of its first operand after them)
   * and the guards on its dividers. Each text wraps to what is left of the row up to the frame's
   * right edge, as the layout leaves it; the first guard follows the label when the label's width
   * changes, so the two never overlap.
   */
  function relabelFragment(fragment: LaidOutSequenceFragment): LaidOutSequenceFragment {
    const now = (translated.fragments ?? []).find((f) => f.id === fragment.id);
    if (now === undefined) return fragment;
    const headerOperand = source.fragments?.find((f) => f.id === fragment.id)?.operands[0]?.id;
    const guardOf = (id: string) => now.operands.find((o) => o.id === id)?.guard;
    const labelChanged =
      fragment.label !== undefined &&
      now.label !== undefined &&
      fragmentLabelText(now.label) !== fragment.label.text;
    const guardChanged = (operand: LaidOutSequenceFragment["operands"][number]) => {
      const guard = guardOf(operand.id);
      return (
        operand.guard !== undefined &&
        guard !== undefined &&
        operandGuardText(guard) !== operand.guard.text
      );
    };
    if (!labelChanged && !fragment.operands.some(guardChanged)) return fragment;

    const right = fragment.x + fragment.width - FRAGMENT_HEADER_GAP;
    const headerGuard = fragment.operands.find((o) => o.id === headerOperand)?.guard;
    const headerHeight = Math.max(
      fragment.tag.height,
      fragment.label?.height ?? 0,
      headerGuard?.height ?? 0,
    );
    // The first guard follows the label on the header row: the label leaves it as much of the
    // row as the guard took in the source, or less when the guard is shorter on one line.
    const headerRaw = headerOperand === undefined ? undefined : guardOf(headerOperand);
    const reserve =
      headerGuard === undefined
        ? 0
        : FRAGMENT_HEADER_GAP +
          Math.min(
            headerGuard.width,
            headerRaw === undefined
              ? headerGuard.width
              : measureText(operandGuardText(headerRaw, Number.POSITIVE_INFINITY), SMALL_FONT_SIZE)
                  .width,
          );
    let out = fragment;
    let cursor = fragment.tag.x + fragment.tag.width + FRAGMENT_HEADER_GAP;
    if (fragment.label !== undefined) {
      let label = fragment.label;
      if (labelChanged) {
        const room = Math.max(right - label.x - reserve, label.width);
        label = retext(
          label,
          fragmentLabelText(now.label as string, Math.max(1, Math.floor(room))),
          "left",
        );
        spill(
          fragment.id,
          "label",
          label,
          { width: room, height: headerHeight },
          `fragments.${fragment.id}.label`,
        );
        out = { ...out, label };
      }
      cursor = label.x + label.width + FRAGMENT_HEADER_GAP;
    }
    const labelMoved = out.label !== fragment.label;
    const operands = fragment.operands.map((operand) => {
      const was = operand.guard;
      if (was === undefined) return operand;
      const inHeader = operand.id === headerOperand;
      const moved = inHeader && labelMoved;
      if (!moved && !guardChanged(operand)) return operand;
      const x = moved ? round(cursor) : was.x;
      const room = right - x;
      const raw = guardOf(operand.id);
      // A guard the translation left as it was keeps its lines while they still fit.
      const keep = raw === undefined || (!guardChanged(operand) && !wider(was.width, room));
      const text = keep ? was.text : operandGuardText(raw, Math.max(1, Math.floor(room)));
      const guard = { ...retext(was, text, "left"), x };
      spill(
        operand.id,
        "guard",
        guard,
        { width: room, height: inHeader ? headerHeight : was.height },
        `operands.${operand.id}.guard`,
      );
      return { ...operand, guard };
    });
    return { ...out, operands };
  }
}

/**
 * A ref marker's list line wrapped to `room`: the label wraps to what the number leaves, and
 * when its last line has no room left for the ref, the end of that line moves down to a line of
 * its own, short enough for the ref to follow it.
 */
function fitMarkerLine(number: number, label: string, toRef: string, room: number): string {
  const width = (text: string) => measureText(text, SMALL_FONT_SIZE).width;
  const ref = width(` → ${toRef}`);
  const lines = wrapText(
    label,
    Math.max(MIN_MARKER_LABEL_WIDTH, Math.floor(room - width(`${number} `))),
    SMALL_FONT_SIZE,
  ).split("\n");
  const last = lines.length - 1;
  const end = lines[last] as string;
  if (wider(width(`${last === 0 ? `${number} ` : ""}${end} → ${toRef}`), room)) {
    const pieces = wrapText(
      end,
      Math.max(MIN_MARKER_LABEL_WIDTH, Math.floor(room - ref)),
      SMALL_FONT_SIZE,
    ).split("\n");
    const tail = pieces.at(-1) as string;
    const head = end.slice(0, end.length - tail.length).trimEnd();
    if (pieces.length > 1 && end.endsWith(tail) && head !== "") lines.splice(last, 1, head, tail);
  }
  return markerLineText(number, lines.join("\n"), toRef, Number.POSITIVE_INFINITY);
}

/**
 * A block of laid-out text with new, already wrapped, text: measured again, kept at its left
 * edge or at its centre. The same block when the text did not change.
 */
function retext<T extends LaidOutText>(block: T, text: string, anchor: "left" | "centre"): T {
  if (text === block.text) return block;
  const size = measureText(text, block.fontSize);
  if (anchor === "left") return { ...block, text, width: size.width, height: size.height };
  return {
    ...block,
    text,
    x: round(block.x + (block.width - size.width) / 2),
    y: round(block.y + (block.height - size.height) / 2),
    width: size.width,
    height: size.height,
  };
}
