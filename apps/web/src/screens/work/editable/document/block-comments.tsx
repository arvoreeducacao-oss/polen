import { ChatCircleIcon, ChatCircleTextIcon } from "../../../../components/icons.tsx";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { DriveBlockAnchorKind, type DriveBlockAnchor } from "@polen/shared";
import { useI18n } from "../../../../lib/i18n.tsx";
import { blockPlaceOf, locateQuote, passageOf } from "../../../drive/comment-threads.ts";
import { DocumentToolsContext } from "./document-tools.ts";

export type BlockMark = { commentId: string; anchor: DriveBlockAnchor };

export type BlockComments = {
  marks: readonly BlockMark[];
  counts: ReadonlyMap<string, number>;
  focused: string | null;
  pending: DriveBlockAnchor | null;
  focusRequest: number;
  canComment: boolean;
  onComment: (anchor: DriveBlockAnchor) => void;
  onFocusBlock: (block: string) => void;
  onBlocks: (live: ReadonlyMap<string, string>) => void;
};

export const BlockCommentsContext = createContext<BlockComments | null>(null);

export function useBlockComments(): BlockComments | null {
  return useContext(BlockCommentsContext);
}

type EditorBlock = { id: string; type: string; props?: Record<string, unknown>; children?: unknown[] };

type BlockEditor = {
  readonly document: unknown[];
  onChange(callback: () => void): () => void;
};

type Chip = { block: string; count: number; top: number; left: number };
type Outline = { top: number; left: number; width: number; height: number; changed: boolean };
type BlockBox = { block: string; top: number; bottom: number; left: number; right: number };
type Pending = { anchor: DriveBlockAnchor; top: number; left: number };

const passageName = "document-comment-passage";
const passageOnName = "document-comment-passage-on";
const chipWidth = 38;
const chipGap = 6;
const outlineInsetX = 6;
const outlineInsetY = 3;
const selectButtonWidth = 104;
const blockChipStep = 30;

function registry(): HighlightRegistry | null {
  return typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null;
}

function kindOf(type: string): DriveBlockAnchor["kind"] | null {
  const kind = DriveBlockAnchorKind.safeParse(type);
  return kind.success ? kind.data : null;
}

function walkBlocks(blocks: unknown[], visit: (block: EditorBlock) => void): void {
  for (const block of blocks as EditorBlock[]) {
    visit(block);
    if (block.children?.length) walkBlocks(block.children, visit);
  }
}

function blockContentOf(root: HTMLElement, block: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`.bn-block[data-id="${CSS.escape(block)}"] > .bn-block-content`);
}

function contentsOf(root: HTMLElement): Map<string, HTMLElement> {
  const contents = new Map<string, HTMLElement>();
  root.querySelectorAll<HTMLElement>(".bn-block[data-id] > .bn-block-content").forEach((content) => {
    const id = content.parentElement?.dataset.id;
    if (id && !contents.has(id)) contents.set(id, content);
  });
  return contents;
}

function inlineOf(content: HTMLElement): HTMLElement | null {
  return content.querySelector<HTMLElement>(".bn-inline-content");
}

function blockText(block: EditorBlock, content: HTMLElement | null): string {
  if (block.type === "image") {
    const caption = typeof block.props?.caption === "string" ? block.props.caption : "";
    const name = typeof block.props?.name === "string" ? block.props.name : "";
    return (caption || name).replace(/\s+/g, " ").trim();
  }
  const inline = content ? inlineOf(content) : null;
  return (inline?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function textNodesOf(root: Element): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

function passageRange(content: HTMLElement, quote: string): Range | null {
  const inline = inlineOf(content);
  if (!inline) return null;
  const nodes = textNodesOf(inline);
  const found = locateQuote(
    nodes.map((node) => node.data),
    quote,
  );
  const start = found ? nodes[found.start.segment] : undefined;
  const end = found ? nodes[found.end.segment] : undefined;
  if (!found || !start || !end) return null;
  const range = document.createRange();
  range.setStart(start, found.start.offset);
  range.setEnd(end, found.end.offset);
  return range;
}

function blockOfNode(node: Node, root: HTMLElement): HTMLElement | null {
  const element = node instanceof Element ? node : node.parentElement;
  const block = element?.closest<HTMLElement>(".bn-block[data-id]") ?? null;
  return block && root.contains(block) ? block : null;
}

export function blockPassageOf(range: Range, root: HTMLElement): DriveBlockAnchor | null {
  const block = blockOfNode(range.startContainer, root);
  const id = block?.getAttribute("data-id");
  const content = id ? blockContentOf(root, id) : null;
  const kind = content ? kindOf(content.getAttribute("data-content-type") ?? "") : null;
  const quote = passageOf(document.getSelection()?.toString() ?? "");
  if (!id || !kind || block !== blockOfNode(range.endContainer, root) || !quote) return null;
  return { block: id, kind, span: "passage", quote };
}

export function BlockCommentMarks({
  editor,
  host,
  comments,
}: {
  editor: BlockEditor;
  host: RefObject<HTMLElement | null>;
  comments: BlockComments;
}) {
  const { t, number } = useI18n();
  const [chips, setChips] = useState<Chip[]>([]);
  const [boxes, setBoxes] = useState<BlockBox[]>([]);
  const [outline, setOutline] = useState<Outline | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selection, setSelection] = useState<Pending | null>(null);
  const reported = useRef("");
  const { marks, counts, focused, pending, onBlocks, canComment } = comments;
  const hasTools = useContext(DocumentToolsContext) !== null;
  const focusedMark = marks.find((mark) => mark.commentId === focused) ?? null;
  const focusedAnchor = focusedMark?.anchor ?? pending;

  useLayoutEffect(() => {
    let frame = 0;
    const highlights = registry();
    const measure = () => {
      const root = host.current;
      if (!root) return;
      const origin = root.getBoundingClientRect();
      const live = new Map<string, string>();
      const nextBoxes: BlockBox[] = [];
      const nextChips: Chip[] = [];
      const contents = contentsOf(root);
      const contentOf = (block: string) => contents.get(block) ?? null;
      walkBlocks(editor.document, (block) => {
        if (!kindOf(block.type)) return;
        const content = contentOf(block.id);
        live.set(block.id, blockText(block, content));
        if (!content) return;
        const rect = content.getBoundingClientRect();
        if (rect.height === 0) return;
        nextBoxes.push({
          block: block.id,
          top: rect.top - origin.top,
          bottom: rect.bottom - origin.top,
          left: rect.left - origin.left,
          right: rect.right - origin.left,
        });
        nextChips.push({
          block: block.id,
          count: counts.get(block.id) ?? 0,
          top: rect.top - origin.top + Math.max(0, Math.min(rect.height, 28) / 2 - 13),
          left: Math.min(rect.right - origin.left + chipGap, origin.width - chipWidth),
        });
      });
      const plain: Range[] = [];
      const on: Range[] = [];
      for (const mark of marks) {
        if (mark.anchor.span !== "passage" || blockPlaceOf(mark.anchor, live) !== "live") continue;
        const content = contentOf(mark.anchor.block);
        const range = content ? passageRange(content, mark.anchor.quote) : null;
        if (range) (mark.commentId === focused ? on : plain).push(range);
      }
      let nextOutline: Outline | null = null;
      if (focusedAnchor) {
        const place = blockPlaceOf(focusedAnchor, live);
        const content = place === "gone" ? null : contentOf(focusedAnchor.block);
        if (content && focusedAnchor.span === "passage" && place === "live" && !focusedMark) {
          const range = passageRange(content, focusedAnchor.quote);
          if (range) on.push(range);
        }
        if (content && (focusedAnchor.span === "block" || place === "changed")) {
          const rect = content.getBoundingClientRect();
          nextOutline = {
            top: rect.top - origin.top - outlineInsetY,
            left: rect.left - origin.left - outlineInsetX,
            width: rect.width + outlineInsetX * 2,
            height: rect.height + outlineInsetY * 2,
            changed: place === "changed",
          };
        }
      }
      highlights?.set(passageName, new Highlight(...plain));
      highlights?.set(passageOnName, new Highlight(...on));
      setBoxes(nextBoxes);
      setChips(nextChips);
      setOutline(nextOutline);
      const signature = [...live].map(([id, text]) => `${id}\u0000${text}`).join("\u0001");
      if (signature !== reported.current) {
        reported.current = signature;
        onBlocks(live);
      }
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const stop = editor.onChange(later);
    const observer = new ResizeObserver(later);
    const root = host.current;
    if (root) {
      observer.observe(root);
      root.querySelectorAll(".bn-editor").forEach((element) => observer.observe(element));
    }
    window.addEventListener("resize", later);
    window.addEventListener("scroll", later, true);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      observer.disconnect();
      window.removeEventListener("resize", later);
      window.removeEventListener("scroll", later, true);
      highlights?.delete(passageName);
      highlights?.delete(passageOnName);
    };
  }, [editor, host, marks, counts, focused, focusedAnchor, focusedMark, onBlocks]);

  const { focusRequest } = comments;
  const scrolledFor = useRef(focusRequest);
  const focusedBlock = focusedMark?.anchor.block ?? null;
  useEffect(() => {
    if (scrolledFor.current === focusRequest || focusedBlock === null) return;
    scrolledFor.current = focusRequest;
    const root = host.current;
    const content = root ? blockContentOf(root, focusedBlock) : null;
    content?.scrollIntoView({ block: "center" });
  }, [focusRequest, focusedBlock, host]);

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const track = (event: PointerEvent) => {
      const at = root.getBoundingClientRect();
      const x = event.clientX - at.left;
      const y = event.clientY - at.top;
      const over = boxes
        .filter((box) => y >= box.top && y <= box.bottom && x >= box.left && x <= box.right + chipGap + chipWidth)
        .sort((first, second) => first.bottom - first.top - (second.bottom - second.top))[0];
      setHovered(over?.block ?? null);
    };
    const leave = () => setHovered(null);
    root.addEventListener("pointermove", track);
    root.addEventListener("pointerleave", leave);
    return () => {
      root.removeEventListener("pointermove", track);
      root.removeEventListener("pointerleave", leave);
    };
  }, [host, boxes]);

  useEffect(() => {
    const root = host.current;
    if (!root || !canComment || hasTools) return;
    const read = () => {
      const chosen = document.getSelection();
      if (!chosen || chosen.isCollapsed || chosen.rangeCount === 0) return setSelection(null);
      const range = chosen.getRangeAt(0);
      const anchor = blockPassageOf(range, root);
      if (!anchor) return setSelection(null);
      const box = root.getBoundingClientRect();
      const rects = range.getClientRects();
      const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
      setSelection({
        anchor,
        top: last.bottom - box.top + 8,
        left: Math.max(0, Math.min(last.right - box.left - selectButtonWidth / 2, box.width - selectButtonWidth)),
      });
    };
    const clearWhenEmpty = () => {
      if (document.getSelection()?.isCollapsed ?? true) setSelection(null);
    };
    root.addEventListener("pointerup", read);
    root.addEventListener("keyup", read);
    document.addEventListener("selectionchange", clearWhenEmpty);
    return () => {
      root.removeEventListener("pointerup", read);
      root.removeEventListener("keyup", read);
      document.removeEventListener("selectionchange", clearWhenEmpty);
    };
  }, [host, canComment, hasTools]);

  const kindOfBlock = (block: string): DriveBlockAnchor["kind"] | null => {
    const root = host.current;
    const content = root ? blockContentOf(root, block) : null;
    return content ? kindOf(content.getAttribute("data-content-type") ?? "") : null;
  };
  const commentOnBlock = (block: string) => {
    const kind = kindOfBlock(block);
    const root = host.current;
    if (!kind || !root) return;
    let quote = "";
    walkBlocks(editor.document, (found) => {
      if (found.id === block) quote = blockText(found, blockContentOf(root, block));
    });
    comments.onComment({ block, kind, span: "block", quote: passageOf(quote) ?? "" });
  };

  return (
    <>
      {outline ? (
        <span
          className={`document-block-focus${outline.changed ? " changed" : ""}`}
          aria-hidden="true"
          style={{ top: outline.top, left: outline.left, width: outline.width, height: outline.height }}
        />
      ) : null}
      {chips.flatMap((chip) => {
        const on = focusedAnchor?.block === chip.block;
        const offering = canComment && chip.block === hovered;
        const buttons = [];
        if (offering) {
          buttons.push(
            <button
              key={`${chip.block}:comment`}
              type="button"
              className="document-row-comments document-block-comments empty"
              style={{ top: chip.top, left: chip.left }}
              aria-label={t("work.document.block.comment")}
              title={t("work.document.block.comment")}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => commentOnBlock(chip.block)}
            >
              <ChatCircleIcon size={18} weight="bold" />
            </button>,
          );
        }
        if (chip.count > 0) {
          const label = t("work.document.block.comments", { count: number(chip.count) });
          buttons.push(
            <button
              key={`${chip.block}:count`}
              type="button"
              className={`document-row-comments document-block-comments${on ? " on" : ""}`}
              style={{ top: chip.top + (offering ? blockChipStep : 0), left: chip.left }}
              aria-label={label}
              title={label}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => comments.onFocusBlock(chip.block)}
            >
              <ChatCircleIcon size={18} weight="bold" />
              <span className="num">{number(chip.count)}</span>
            </button>,
          );
        }
        return buttons;
      })}
      {selection ? (
        <button
          type="button"
          className="btn sm drive-select-comment"
          style={{ top: selection.top, left: selection.left }}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            comments.onComment(selection.anchor);
            document.getSelection()?.removeAllRanges();
            setSelection(null);
          }}
        >
          <ChatCircleTextIcon size={14} />
          {t("drive.comments.onSelection")}
        </button>
      ) : null}
    </>
  );
}
