import { useEditorState } from "@blocknote/react";
import { ArrowDownIcon, ArrowUpIcon, CaretDownIcon, CaretRightIcon, TextAaIcon, XIcon } from "@phosphor-icons/react";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { parseCellDate } from "@polen/shared";
import { useI18n } from "../../../../lib/i18n.tsx";
import { usePhoneWidth } from "../../../../lib/layout.tsx";
import { keyboardPlatform, shortcutText } from "../../../../lib/keyboard.ts";
import { onDocumentAsked } from "./document-requests.ts";
import type { DocumentBlockEditor } from "./document-tools.ts";
import {
  findStateOf,
  hideRows,
  replaceCurrent,
  replaceEvery,
  searchFor,
  stepFound,
  stopFinding,
} from "./find-extension.ts";
import { findShortcut } from "./find-shortcut.ts";
import { revealFound, searchStart } from "./document-place.ts";
import type { HiddenRows } from "./find-text.ts";
import { formatCellDate } from "./table-columns.tsx";

const longestPrefill = 200;
const longDocument = 60_000;
const typingPauseMs = 120;
const wholePage = ".drive-item-main";

type Opened = { replacing: boolean; turn: number };
type Outcome = { replaced: number; kept: number };
type LastSearch = { text: string; matchCase: boolean };

function summaryOf(editor: DocumentBlockEditor) {
  const { query, found, current, outOfSight } = findStateOf(editor.prosemirrorState);
  return {
    searched: query.text,
    total: found.length,
    current,
    outOfSight,
    kept: found[current]?.kept ?? false,
    replaceable: found.some((text) => !text.kept),
  };
}

function FindBar({
  editor,
  host,
  locked,
  opened,
  last,
  onReplacing,
  onClose,
}: {
  editor: DocumentBlockEditor;
  host: RefObject<HTMLDivElement | null>;
  locked: boolean;
  opened: Opened;
  last: RefObject<LastSearch>;
  onReplacing: (replacing: boolean) => void;
  onClose: () => void;
}) {
  const { t, plural, locale, number } = useI18n();
  const [{ text: query, matchCase }, setSearch] = useState<LastSearch>(() => ({ ...last.current, text: "" }));
  const [replacement, setReplacement] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const start = useRef(0);
  const { searched, total, current, outOfSight, kept, replaceable } = useEditorState({
    editor,
    selector: ({ editor: now }) => summaryOf(now),
  });
  const replacing = opened.replacing && !locked;
  const phone = usePhoneWidth();
  const dateText = useCallback(
    (value: string) => {
      const date = parseCellDate(value);
      return date ? formatCellDate(date, locale) : value;
    },
    [locale],
  );
  const dispatch = (tr: Transaction | null) => {
    if (!tr) return;
    editor.prosemirrorView.dispatch(tr);
    revealFound(host.current);
  };
  const pause = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchNow = () => {
    if (pause.current) clearTimeout(pause.current);
    pause.current = null;
    dispatch(searchFor(editor.prosemirrorState, last.current, start.current, dateText));
  };
  const caughtUp = () => {
    if (!pause.current) return false;
    searchNow();
    return true;
  };
  const search = (text: string, exact: boolean) => {
    last.current = { text, matchCase: exact };
    setSearch(last.current);
    setOutcome(null);
    if (editor.prosemirrorState.doc.content.size < longDocument) {
      searchNow();
      return;
    }
    if (pause.current) clearTimeout(pause.current);
    pause.current = setTimeout(() => searchAgain.current.now(), typingPauseMs);
  };
  const step = (by: 1 | -1) => {
    if (caughtUp()) return;
    setOutcome(null);
    dispatch(stepFound(editor.prosemirrorState, by));
  };
  const replaceOne = () => {
    if (caughtUp()) return;
    setOutcome(null);
    dispatch(replaceCurrent(editor.prosemirrorState, replacement) ?? stepFound(editor.prosemirrorState, 1));
  };
  const replaceAll = () => {
    caughtUp();
    const done = replaceEvery(editor.prosemirrorState, replacement);
    if (!done) return;
    dispatch(done.tr);
    setOutcome({ replaced: done.replaced, kept: done.kept });
  };
  const undo = () => {
    editor.undo();
    revealFound(host.current);
    setOutcome(null);
    searchField.current?.focus();
  };

  const searchAgain = useRef({ text: search, now: searchNow });
  searchAgain.current = { text: search, now: searchNow };
  useEffect(
    () => () => {
      if (pause.current) clearTimeout(pause.current);
    },
    [],
  );
  useLayoutEffect(() => {
    start.current = searchStart(editor.prosemirrorView, host.current);
    const chosen = editor.getSelectedText();
    const asked = chosen && chosen.length <= longestPrefill && !chosen.includes("\n") ? chosen : last.current.text;
    const { doc, selection, tr } = editor.prosemirrorState;
    if (!selection.empty)
      editor.prosemirrorView.dispatch(tr.setSelection(TextSelection.near(doc.resolve(selection.from))));
    if (asked) searchAgain.current.text(asked, last.current.matchCase);
    searchField.current?.focus({ preventScroll: true });
    searchField.current?.select();
  }, [editor, host, last, opened.turn]);
  useEffect(
    () =>
      editor.onFocusChange((_, { focused }) => {
        if (focused) setOutcome(null);
      }),
    [editor],
  );

  const onKeyDown = (event: ReactKeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    const pressed = (event.metaKey || event.ctrlKey) && !event.altKey;
    const key = event.key.toLowerCase();
    if (pressed && key === "g") {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (outcome && pressed && !event.shiftKey && key === "z") {
      event.preventDefault();
      undo();
    }
  };
  const count =
    !query || query !== searched || outcome
      ? ""
      : total === 0
        ? t("work.document.find.none")
        : t("work.document.find.count", { current: number(current + 1), total: number(total) });
  const notes = [
    outcome ? plural("work.document.find.replaced", outcome.replaced) : null,
    (replacing && kept && !outcome) || outcome?.kept ? t("work.document.find.kept") : null,
    outOfSight > 0 ? plural("work.document.find.outOfSight", outOfSight) : null,
  ].filter((note) => note !== null);

  const caseButton = (
    <button
      type="button"
      className={`ib${matchCase ? " on" : ""}`}
      aria-label={t("work.document.find.matchCase")}
      title={t("work.document.find.matchCase")}
      aria-pressed={matchCase}
      onClick={() => search(query, !matchCase)}
    >
      <TextAaIcon size={18} weight="bold" />
    </button>
  );

  return (
    <div
      className="document-find-box"
      role="search"
      aria-label={t("work.document.find.open")}
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="document-find-row">
        {locked ? null : (
          <button
            type="button"
            className="ib"
            aria-label={t("work.document.find.withReplace")}
            title={t("work.document.find.withReplace")}
            aria-expanded={replacing}
            onClick={() => onReplacing(!replacing)}
          >
            {replacing ? <CaretDownIcon size={16} weight="bold" /> : <CaretRightIcon size={16} weight="bold" />}
          </button>
        )}
        <div className="field document-find-field">
          <input
            ref={searchField}
            type="text"
            value={query}
            placeholder={t("work.document.find.search")}
            aria-label={t("work.document.find.search")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            onChange={(event) => search(event.target.value, matchCase)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              step(event.shiftKey ? -1 : 1);
            }}
          />
          <span className="document-find-count" role="status">
            {count}
          </span>
        </div>
        {phone ? null : caseButton}
        <button
          type="button"
          className="ib"
          aria-label={t("work.document.find.previous")}
          title={t("work.document.find.previous")}
          disabled={total === 0}
          onClick={() => step(-1)}
        >
          <ArrowUpIcon size={16} weight="bold" />
        </button>
        <button
          type="button"
          className="ib"
          aria-label={t("work.document.find.next")}
          title={t("work.document.find.next")}
          disabled={total === 0}
          onClick={() => step(1)}
        >
          <ArrowDownIcon size={16} weight="bold" />
        </button>
        <button type="button" className="ib" aria-label={t("common.close")} title={t("common.close")} onClick={onClose}>
          <XIcon size={16} weight="bold" />
        </button>
      </div>
      {replacing ? (
        <div className="document-find-row replace">
          {phone ? caseButton : null}
          <div className="field document-find-field">
            <input
              type="text"
              value={replacement}
              placeholder={t("work.document.find.replaceWith")}
              aria-label={t("work.document.find.replaceWith")}
              autoComplete="off"
              enterKeyHint="go"
              onChange={(event) => setReplacement(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                replaceOne();
              }}
            />
          </div>
          <button type="button" className="btn sm" disabled={total === 0 || kept} onClick={replaceOne}>
            {t("work.document.find.replace")}
          </button>
          <button type="button" className="btn sm" disabled={!replaceable} onClick={replaceAll}>
            {t("work.document.find.replaceAll")}
          </button>
        </div>
      ) : null}
      {notes.length > 0 ? (
        <p className={`document-find-note${locked ? "" : " aligned"}`} role="status">
          <span>{notes.join(" · ")}</span>
          {outcome ? (
            <button type="button" className="btn g sm" title={shortcutText("Mod+Z")} onClick={undo}>
              {t("work.document.find.undo")}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

export function DocumentFind({
  editor,
  host,
  artifactId,
  locked,
  hidden,
}: {
  editor: DocumentBlockEditor;
  host: RefObject<HTMLDivElement | null>;
  artifactId: string;
  locked: boolean;
  hidden: HiddenRows;
}) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<Element | null>(null);
  const last = useRef<LastSearch>({ text: "", matchCase: false });
  const isOpen = opened !== null;
  const open = useCallback((replacing: boolean) => {
    if (!bar.current?.contains(document.activeElement)) cameFrom.current = document.activeElement;
    setOpened((now) => ({ replacing: replacing || (now?.replacing ?? false), turn: (now?.turn ?? 0) + 1 }));
  }, []);
  const close = useCallback(() => {
    setOpened(null);
    const { prosemirrorView: view } = editor;
    view.dispatch(stopFinding(view.state, !locked));
    if (!locked) view.focus();
    else if (cameFrom.current instanceof HTMLElement && cameFrom.current.isConnected)
      cameFrom.current.focus({ preventScroll: true });
  }, [editor, locked]);

  useEffect(() => onDocumentAsked(artifactId, "find", () => open(false)), [artifactId, open]);
  useEffect(() => {
    const view = editor.prosemirrorView;
    if (!view.isDestroyed) view.dispatch(hideRows(view.state, hidden));
  }, [editor, hidden]);
  useEffect(() => {
    let inside = false;
    const touched = (event: PointerEvent) => {
      inside = event.target instanceof Node && host.current?.contains(event.target) === true;
    };
    const pressed = (event: KeyboardEvent) => {
      const asked = findShortcut(event, keyboardPlatform());
      const root = host.current;
      if (!asked || !root || root.getClientRects().length === 0) return;
      const near = inside || (event.target instanceof Node && root.contains(event.target));
      if (!near && !root.closest(wholePage)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const inBar = bar.current?.contains(document.activeElement) === true;
      if (asked === "find" && inBar) return;
      if (asked === "replace" && locked) return;
      event.preventDefault();
      open(asked === "replace");
    };
    window.addEventListener("pointerdown", touched, true);
    window.addEventListener("keydown", pressed, true);
    return () => {
      window.removeEventListener("pointerdown", touched, true);
      window.removeEventListener("keydown", pressed, true);
    };
  }, [host, locked, open]);

  return (
    <div className="document-find" ref={bar} data-open={isOpen}>
      {opened ? (
        <FindBar
          editor={editor}
          host={host}
          locked={locked}
          opened={opened}
          last={last}
          onReplacing={(replacing) => setOpened((now) => (now ? { ...now, replacing } : now))}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
