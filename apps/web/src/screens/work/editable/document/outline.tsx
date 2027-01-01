import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useI18n } from "../../../../lib/i18n.tsx";
import { goToBlock, sightOf } from "./document-place.ts";
import type { DocumentBlockEditor } from "./document-tools.ts";
import {
  fewerHeadings,
  headingsOf,
  lastAbove,
  sameHeadings,
  shownFor,
  type OutlineHeading,
} from "./outline-headings.ts";

const readingLine = 120;
const blockClass = ".bn-block-outer";
const fewest = 2;
const mostLines = 60;
const closeDelayMs = 180;
const settleMs = 120;
const takeoverEvents = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

export function useHeadings(editor: DocumentBlockEditor): readonly OutlineHeading[] {
  const [headings, setHeadings] = useState(() => headingsOf(editor.prosemirrorState.doc));
  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const look = () => {
      waiting = null;
      const now = headingsOf(editor.prosemirrorState.doc);
      setHeadings((before) => (sameHeadings(before, now) ? before : now));
    };
    look();
    const stop = editor.onChange(() => {
      waiting ??= setTimeout(look, settleMs);
    });
    return () => {
      stop();
      if (waiting) clearTimeout(waiting);
    };
  }, [editor]);
  return headings;
}

function shownBlock(root: HTMLElement, id: string): HTMLElement {
  let block = root.querySelector<HTMLElement>(`${blockClass}[data-id="${CSS.escape(id)}"]`);
  while (block && block.getClientRects().length === 0)
    block = block.parentElement?.closest<HTMLElement>(blockClass) ?? null;
  return block ?? root;
}

export function useHeadingRead(host: RefObject<HTMLElement | null>, headings: readonly OutlineHeading[]) {
  const [read, setRead] = useState<string | null>(null);
  const chosen = useRef(false);
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      const root = host.current;
      if (!root || chosen.current) return;
      const line = sightOf(root).top + readingLine;
      const blockOf = (index: number) => shownBlock(root, headings[index]?.id ?? "");
      const last = lastAbove(
        headings.length,
        line,
        (index) => blockOf(index).getBoundingClientRect().top,
        (index) => blockOf(index).dataset.id === headings[index]?.id,
      );
      setRead(headings[Math.max(last, 0)]?.id ?? null);
    };
    const later = () => {
      frame ||= requestAnimationFrame(look);
    };
    const scrolled = (event: Event) => {
      if (event.target instanceof Node && host.current && event.target.contains(host.current)) later();
    };
    const takeOver = () => {
      chosen.current = false;
    };
    look();
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    for (const name of takeoverEvents) window.addEventListener(name, takeOver, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", scrolled, { capture: true });
      for (const name of takeoverEvents) window.removeEventListener(name, takeOver, { capture: true });
    };
  }, [host, headings]);
  const choose = useCallback((id: string) => {
    chosen.current = true;
    setRead(id);
  }, []);
  return { read, choose };
}

function depthStyle(depth: number): CSSProperties {
  return { "--depth": depth } as CSSProperties;
}

function OutlineNav({ headings, host }: { headings: readonly OutlineHeading[]; host: RefObject<HTMLElement | null> }) {
  const { t } = useI18n();
  const { read, choose } = useHeadingRead(host, headings);
  const lines = useMemo(() => fewerHeadings(headings, mostLines), [headings]);
  const lineRead = shownFor(headings, lines, read);
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const rail = useRef<HTMLButtonElement>(null);
  const stay = () => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = null;
  };
  useEffect(() => stay, []);
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!box || !row) return;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    const below = row.offsetTop + row.offsetHeight - box.clientHeight;
    if (below > box.scrollTop) box.scrollTop = below;
  }, [read, open]);
  return (
    <nav
      className="document-outline-nav"
      aria-label={t("work.document.outline")}
      data-open={open}
      onPointerEnter={(event) => {
        stay();
        if (event.pointerType === "mouse") setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") closing.current = setTimeout(() => setOpen(false), closeDelayMs);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover"))
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
        rail.current?.focus();
      }}
    >
      <button
        ref={rail}
        type="button"
        className="document-outline-rail"
        aria-label={t("work.document.outline")}
        aria-expanded={open}
        onClick={() => {
          flushSync(() => setOpen(true));
          list.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
        }}
      >
        {lines.map(({ id, depth }) => (
          <span key={id} className={id === lineRead ? "on" : undefined} style={depthStyle(depth)} />
        ))}
      </button>
      <ol className="document-outline-list" ref={list}>
        {headings.map(({ id, depth, text }) => (
          <li key={id} style={depthStyle(depth)}>
            <button
              type="button"
              title={text}
              aria-current={id === read}
              onClick={() => {
                choose(id);
                if (host.current) goToBlock(host.current, id);
                setOpen(false);
                rail.current?.focus({ preventScroll: true });
              }}
            >
              {text}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function DocumentOutline({
  editor,
  host,
}: {
  editor: DocumentBlockEditor;
  host: RefObject<HTMLElement | null>;
}) {
  const headings = useHeadings(editor);
  return (
    <div className="document-outline">
      {headings.length < fewest ? null : <OutlineNav headings={headings} host={host} />}
    </div>
  );
}
