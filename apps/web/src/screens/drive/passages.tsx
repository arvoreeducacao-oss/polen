import { ChatCircleTextIcon } from "../../components/icons.tsx";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ComponentType,
  type RefObject,
} from "react";
import type { DriveCommentAnchor } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { locateQuote, passageOf } from "./comment-threads.ts";

export type PassageMark = { commentId: string; pin: number; anchor: DriveCommentAnchor };

type PinSpot = { commentId: string; pin: number; top: number; left: number };
type Pending = { anchor: DriveCommentAnchor; top: number; left: number };

export type PassageBarProps = {
  container: RefObject<HTMLElement | null>;
  commentOn: (range: Range) => (() => void) | null;
};

export const PassageBarContext = createContext<ComponentType<PassageBarProps> | null>(null);

const messageAttribute = "data-drive-message";
const markName = "drive-comment-passage";
const focusName = "drive-comment-passage-on";
const pinSize = 18;
const pinGap = 6;
const selectButtonWidth = 104;

function registry(): HighlightRegistry | null {
  return typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null;
}

function textNodesOf(root: Element): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

function rangeOf(message: Element, quote: string): Range | null {
  const nodes = textNodesOf(message);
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

function endOfBlock(range: Range, message: Element): DOMRect | null {
  const start = range.endContainer;
  let block: Element | null = start instanceof Element ? start : start.parentElement;
  while (block && block !== message && getComputedStyle(block).display === "inline") block = block.parentElement;
  const whole = document.createRange();
  whole.selectNodeContents(block ?? message);
  const rects = whole.getClientRects();
  return rects[rects.length - 1] ?? null;
}

function messageOf(node: Node, root: HTMLElement): HTMLElement | null {
  const element = node instanceof Element ? node : node.parentElement;
  const message = element?.closest<HTMLElement>(`[${messageAttribute}]`) ?? null;
  return message && root.contains(message) ? message : null;
}

export function usePassagePins(
  container: RefObject<HTMLElement | null>,
  marks: readonly PassageMark[],
  focused: string | null,
): PinSpot[] {
  const [pins, setPins] = useState<PinSpot[]>([]);
  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const highlights = registry();
    const measure = () => {
      const box = root.getBoundingClientRect();
      const plain: Range[] = [];
      const on: Range[] = [];
      const spots: PinSpot[] = [];
      for (const mark of marks) {
        const message = root.querySelector(`[${messageAttribute}="${CSS.escape(mark.anchor.messageId)}"]`);
        const range = message ? rangeOf(message, mark.anchor.quote) : null;
        if (!range) continue;
        (mark.commentId === focused ? on : plain).push(range);
        const last = message ? endOfBlock(range, message) : null;
        if (!last) continue;
        const top = last.top - box.top + (last.height - pinSize) / 2;
        const sharing = spots.filter((spot) => Math.abs(spot.top - top) < 2).length;
        spots.push({
          commentId: mark.commentId,
          pin: mark.pin,
          top,
          left: Math.min(last.right - box.left + pinGap + sharing * (pinSize + 4), box.width - pinSize),
        });
      }
      highlights?.set(markName, new Highlight(...plain));
      highlights?.set(focusName, new Highlight(...on));
      setPins(spots);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => {
      observer.disconnect();
      highlights?.delete(markName);
      highlights?.delete(focusName);
    };
  }, [container, marks, focused]);
  return pins;
}

export function PassagePins({
  pins,
  focused,
  onFocus,
}: {
  pins: readonly PinSpot[];
  focused: string | null;
  onFocus: (commentId: string) => void;
}) {
  const { t } = useI18n();
  useEffect(() => {
    if (focused) document.getElementById(`drive-pin-${focused}`)?.scrollIntoView({ block: "nearest" });
  }, [focused]);
  return (
    <>
      {pins.map((spot) => (
        <button
          key={spot.commentId}
          id={`drive-pin-${spot.commentId}`}
          type="button"
          className={`drive-pin drive-pin-float${spot.commentId === focused ? " on" : ""}`}
          style={{ top: spot.top, left: spot.left }}
          aria-label={t("drive.comments.pin", { number: spot.pin })}
          onClick={() => onFocus(spot.commentId)}
        >
          {spot.pin}
        </button>
      ))}
    </>
  );
}

function anchorOf(range: Range, root: HTMLElement): DriveCommentAnchor | null {
  const message = messageOf(range.startContainer, root);
  const quote = passageOf(document.getSelection()?.toString() ?? "");
  const messageId = message?.getAttribute(messageAttribute);
  if (!message || message !== messageOf(range.endContainer, root) || !quote || !messageId) return null;
  return { messageId, quote };
}

type SelectionCommentProps = {
  container: RefObject<HTMLElement | null>;
  onComment: (anchor: DriveCommentAnchor) => void;
};

export function SelectionComment({ container, onComment }: SelectionCommentProps) {
  const Bar = useContext(PassageBarContext);
  if (!Bar) return <SelectionButton container={container} onComment={onComment} />;
  return (
    <Bar
      container={container}
      commentOn={(range) => {
        const anchor = container.current ? anchorOf(range, container.current) : null;
        return anchor ? () => onComment(anchor) : null;
      }}
    />
  );
}

function SelectionButton({ container, onComment }: SelectionCommentProps) {
  const { t } = useI18n();
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const read = () => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return setPending(null);
      const range = selection.getRangeAt(0);
      const anchor = anchorOf(range, root);
      if (!anchor) return setPending(null);
      const box = root.getBoundingClientRect();
      const rects = range.getClientRects();
      const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
      setPending({
        anchor,
        top: last.bottom - box.top + 6,
        left: Math.max(0, Math.min(last.right - box.left - selectButtonWidth / 2, box.width - selectButtonWidth)),
      });
    };
    const clearWhenEmpty = () => {
      if (document.getSelection()?.isCollapsed ?? true) setPending(null);
    };
    root.addEventListener("pointerup", read);
    root.addEventListener("keyup", read);
    document.addEventListener("selectionchange", clearWhenEmpty);
    return () => {
      root.removeEventListener("pointerup", read);
      root.removeEventListener("keyup", read);
      document.removeEventListener("selectionchange", clearWhenEmpty);
    };
  }, [container]);
  if (!pending) return null;
  return (
    <button
      type="button"
      className="btn sm drive-select-comment"
      style={{ top: pending.top, left: pending.left }}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => {
        onComment(pending.anchor);
        document.getSelection()?.removeAllRanges();
        setPending(null);
      }}
    >
      <ChatCircleTextIcon size={14} />
      {t("drive.comments.onSelection")}
    </button>
  );
}
