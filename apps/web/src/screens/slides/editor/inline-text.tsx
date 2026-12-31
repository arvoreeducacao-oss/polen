import { useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";
import type { SlidePlaceholder, TextSpan } from "../blueprint.ts";
import { fitAround } from "../fit.ts";
import { spanStyle } from "../rich-text-view.tsx";
import { fillEditable, readEditable } from "./inline-dom.ts";

const placeholderKeys: Record<SlidePlaceholder, MessageKey> = {
  kicker: "slides.placeholder.kicker",
  title: "slides.placeholder.title",
  subtitle: "slides.placeholder.subtitle",
  body: "slides.placeholder.body",
  heading: "slides.placeholder.heading",
  text: "slides.placeholder.text",
  value: "slides.placeholder.value",
  label: "slides.placeholder.label",
  quote: "slides.placeholder.quote",
  attribution: "slides.placeholder.attribution",
  step: "slides.placeholder.step",
  footer: "slides.placeholder.footer",
};

function refit(element: HTMLElement): void {
  const block = element.closest<HTMLElement>("[data-fit]");
  if (block) fitAround(block);
}

function caretAtLineStart(line: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return false;
  const range = selection.getRangeAt(0).cloneRange();
  range.setStart(line, 0);
  return range.toString().length === 0;
}

function currentLine(root: HTMLElement): HTMLElement | null {
  const anchor = window.getSelection()?.anchorNode ?? null;
  let node: Node | null = anchor;
  while (node && node !== root) {
    if (node instanceof HTMLElement && node.parentElement === root) return node;
    node = node.parentNode;
  }
  return null;
}

export function EditableText({
  span,
  readOnly,
  onCommit,
  onFocusPath,
}: {
  span: TextSpan;
  readOnly: boolean;
  onCommit: (path: string, text: string) => boolean;
  onFocusPath?: (path: string | null) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const editing = useRef(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || editing.current) return;
    fillEditable(element, span.text, span.multiline);
  }, [span.text, span.multiline]);

  const commit = () => {
    const element = ref.current;
    editing.current = false;
    onFocusPath?.(null);
    if (!element || span.path === null) return;
    const next = readEditable(element, span.multiline);
    if (next === span.text) {
      fillEditable(element, span.text, span.multiline);
      return;
    }
    if (!onCommit(span.path, next)) fillEditable(element, span.text, span.multiline);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = ref.current;
    if (!element) return;
    const modifier = event.metaKey || event.ctrlKey;
    if (modifier && (event.key === "b" || event.key === "i")) {
      event.preventDefault();
      document.execCommand(event.key === "b" ? "bold" : "italic");
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      fillEditable(element, span.text, span.multiline);
      editing.current = false;
      element.blur();
      return;
    }
    if (event.key === "Enter" && !span.multiline) {
      event.preventDefault();
      element.blur();
      return;
    }
    const line = span.multiline ? currentLine(element) : null;
    if (line?.dataset.bullet === "true") {
      const empty = !line.textContent?.trim();
      if ((event.key === "Backspace" && caretAtLineStart(line)) || (event.key === "Enter" && empty)) {
        event.preventDefault();
        delete line.dataset.bullet;
        line.className = "deck-p";
        refit(element);
      }
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, span.multiline ? text : text.replace(/\s*\n\s*/g, " "));
  };

  const placeholder = span.placeholder ? t(placeholderKeys[span.placeholder]) : "";

  return (
    <div
      ref={ref}
      className={`deck-span deck-editable role-${span.role}${span.optional ? " optional" : ""}`}
      style={spanStyle(span)}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={span.multiline}
      aria-label={placeholder}
      data-placeholder={placeholder}
      data-path={span.path ?? undefined}
      spellCheck
      onFocus={() => {
        editing.current = true;
        onFocusPath?.(span.path);
      }}
      onBlur={commit}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onInput={(event) => refit(event.currentTarget)}
    />
  );
}
