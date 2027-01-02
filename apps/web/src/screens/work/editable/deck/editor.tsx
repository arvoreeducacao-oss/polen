import {
  HtmlDeck,
  htmlDeckSlideSteps,
  htmlDeckSlideTitle,
  type HtmlDeckFrameEvent,
  type HtmlDeckSlide,
} from "@polen/shared";
import type { LiveRoomSnapshot } from "@polen/shared/live-room";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react";
import { CursorTextIcon, PlayCircleIcon, SparkleIcon, StackIcon } from "../../../../components/icons.tsx";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import {
  DeckFrame,
  useDeckAssets,
  type DeckFrameAssets,
  type DeckFrameHandle,
  type DeckFrameView,
} from "../../../deck/deck-frame.tsx";
import { DeckSlideThumbnail } from "../../../deck/deck-thumbnail.tsx";
import {
  elementKey,
  elementTarget,
  toolbarPlace,
  useStageSize,
  type SelectedElement,
} from "../../../deck/selection.ts";
import { ThumbPeople, usePersonName } from "../../../slides/editor/deck-people.tsx";
import { useDeckHistory } from "../../../slides/editor/history.ts";
import { SlideStageContext, type SlideListProps } from "../../../slides/slide-stage.ts";
import type { EditableEditorProps } from "../kind-view.tsx";
import { useLiveRoomContent } from "../live-room-content.ts";
import type { DeckPerson } from "../presentation/deck-presence.ts";
import { useEditorMode } from "../use-editor-mode.ts";
import {
  htmlSlideAnchorOf,
  liveHtmlSlidesOf,
  liveSlidesSignature,
  useSlideComments,
} from "../presentation/slide-comments.ts";
import "../../../slides/slides.css";
import "./deck.css";

const frameWidth = 1920;
const playFirstDelay = 1100;
const playStepDelay = 900;

export function roomHtmlDeck(snapshot: LiveRoomSnapshot | null): HtmlDeck | null {
  if (snapshot?.kind !== "deck") return null;
  const parsed = HtmlDeck.safeParse(snapshot.content);
  return parsed.success ? parsed.data : null;
}

export function withSlide(deck: HtmlDeck, slideId: string, change: Partial<HtmlDeckSlide>): HtmlDeck {
  return { ...deck, slides: deck.slides.map((slide) => (slide.id === slideId ? { ...slide, ...change } : slide)) };
}

function SlideThumb({
  css,
  slide,
  index,
  assets,
  selected,
  people,
  comments,
  onSelect,
}: {
  css: string;
  slide: HtmlDeckSlide;
  index: number;
  assets: DeckFrameAssets;
  selected: boolean;
  people: readonly DeckPerson[];
  comments: number;
  onSelect: () => void;
}) {
  const { t, number } = useI18n();
  const nameOf = usePersonName();
  const plainLabel = t("deck.slideThumb", { index: index + 1 });
  const withPeople =
    people.length > 0
      ? t("slides.editor.peopleOnSlide", { label: plainLabel, names: people.map(nameOf).join(", ") })
      : plainLabel;
  const label = comments > 0 ? t("slides.editor.slideComments", { label: withPeople, count: comments }) : withPeople;
  return (
    <li className={`html-deck-thumb${selected ? " on" : ""}`}>
      <span className="html-deck-thumb-number">
        {index + 1}
        {htmlDeckSlideSteps(slide.html) > 0 ? <StackIcon size={11} /> : null}
      </span>
      <div className="html-deck-thumb-slide">
        <DeckSlideThumbnail css={css} slide={slide} assets={assets} title={plainLabel} className="html-deck-frame" />
        <ThumbPeople people={people} />
        {comments > 0 ? (
          <span className="deck-thumb-comments num" aria-hidden="true">
            {number(comments)}
          </span>
        ) : null}
        <button
          className="html-deck-thumb-button"
          aria-label={label}
          aria-current={selected ? "true" : undefined}
          onClick={onSelect}
        />
      </div>
    </li>
  );
}

function SpeakerNotes({
  slide,
  readOnly,
  onCommit,
}: {
  slide: HtmlDeckSlide;
  readOnly: boolean;
  onCommit: (notes: string) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const value = draft && draft.id === slide.id ? draft.text : slide.notes;
  return (
    <label className="html-deck-notes">
      <span className="html-deck-notes-label">{t("deck.notes")}</span>
      <textarea
        value={value}
        readOnly={readOnly}
        maxLength={10000}
        rows={2}
        placeholder={t("deck.notesPlaceholder")}
        onChange={(event) => setDraft({ id: slide.id, text: event.target.value })}
        onBlur={() => {
          if (draft && draft.id === slide.id && draft.text !== slide.notes) onCommit(draft.text);
          setDraft(null);
        }}
      />
    </label>
  );
}

export default function HtmlDeckEditor({
  artifactId,
  version,
  title,
  content: savedContent,
  readOnly: viewOnly,
  onChange,
  onAskPolen,
  onFocusTarget,
  room = null,
}: EditableEditorProps<HtmlDeck>) {
  const { t, plural } = useI18n();
  const { ref, mode } = useEditorMode();
  const slideStage = useContext(SlideStageContext);
  const [opened, setOpened] = useState(false);
  const stage = useStageSize();
  const frame = useRef<DeckFrameHandle>(null);
  const live = useLiveRoomContent(room, roomHtmlDeck);
  const content = live.content ?? savedContent;
  const readOnly = viewOnly || (room !== null && !live.writable);
  const ownHistory = useDeckHistory(content, onChange);
  const roomHistory = live.history;
  const [held, setHeld] = useState<{ deck: HtmlDeck; base: LiveRoomSnapshot } | null>(null);
  const shownDeck = held?.deck ?? content;
  const history = useMemo(
    () =>
      live.content
        ? {
            ...roomHistory,
            undo: () => {
              setHeld(null);
              roomHistory.undo();
            },
            redo: () => {
              setHeld(null);
              roomHistory.redo();
            },
          }
        : ownHistory,
    [live.content, roomHistory, ownHistory],
  );
  const assets = useDeckAssets(content);
  const [chosen, setChosen] = useState(0);
  const index = Math.min(chosen, content.slides.length - 1);
  const slide = content.slides[index] as HtmlDeckSlide;
  const steps = htmlDeckSlideSteps(slide.html);
  const [selection, setSelection] = useState<{ deck: HtmlDeck; event: SelectedElement } | null>(null);
  const selected =
    selection && selection.deck === shownDeck && selection.event.index === index ? selection.event : null;
  const [playing, setPlaying] = useState<{ slideId: string; step: number } | null>(null);
  const play = playing && playing.slideId === slide.id ? playing : null;

  useEffect(() => {
    onFocusTarget?.(slide.id);
  }, [onFocusTarget, slide.id]);

  const publish = live.publish;
  useEffect(() => {
    if (room) publish(slide.id, []);
  }, [room, publish, slide.id]);

  useEffect(() => {
    if (!play) return;
    const timer = setTimeout(
      () => setPlaying(play.step < steps ? { slideId: play.slideId, step: play.step + 1 } : null),
      play.step === 0 ? playFirstDelay : playStepDelay,
    );
    return () => clearTimeout(timer);
  }, [play, steps]);

  const view = useMemo<DeckFrameView>(
    () => ({
      index,
      step: play ? play.step : steps,
      play: Boolean(play),
      mode: "slide",
      editable: !readOnly && !play,
      badges: !play,
      transition: null,
    }),
    [index, play, steps, readOnly],
  );

  const goTo = useCallback(
    (next: number) => {
      const at = Math.max(0, Math.min(content.slides.length - 1, next));
      setChosen(at);
      setSelection(null);
      setHeld(null);
      setPlaying(null);
    },
    [content.slides.length],
  );

  const slideComments = useSlideComments();
  const reportSlides = slideComments?.onSlides;
  const reportedSlides = useRef("");
  useEffect(() => {
    if (!reportSlides) return;
    const live = liveHtmlSlidesOf(content);
    const signature = liveSlidesSignature(live);
    if (signature === reportedSlides.current) return;
    reportedSlides.current = signature;
    reportSlides(live);
  }, [content, reportSlides]);
  const reportTarget = slideComments?.onTarget;
  useEffect(() => {
    reportTarget?.(htmlSlideAnchorOf(slide, selected));
  }, [reportTarget, slide, selected]);
  const commentMark = slideComments?.marks.find((mark) => mark.commentId === slideComments.focused) ?? null;
  const commentAnchor = commentMark?.anchor ?? slideComments?.pending ?? null;
  const commentRequest = slideComments?.focusRequest ?? 0;
  const commentSlide = commentAnchor?.slide ?? null;
  const commentPath = commentAnchor?.piece?.element?.path ?? null;
  const [pickOnShow, setPickOnShow] = useState<{ index: number; path: string } | null>(null);
  const slidesNow = useRef(content.slides);
  slidesNow.current = content.slides;
  const indexNow = useRef(index);
  indexNow.current = index;
  useEffect(() => {
    if (commentSlide === null) return;
    const at = slidesNow.current.findIndex((candidate) => candidate.id === commentSlide);
    if (at < 0) return;
    if (at === indexNow.current) {
      if (commentPath) frame.current?.pick(commentPath);
      return;
    }
    goTo(at);
    setPickOnShow(commentPath ? { index: at, path: commentPath } : null);
  }, [commentSlide, commentPath, commentRequest, goTo]);

  const ask = (label: string, targets: string[]) => onAskPolen?.({ artifactId, version, targets, label });

  const askSlide = () => ask(t("deck.askLabel.slide", { index: index + 1 }), [slide.id]);

  const askNewSlide = (at: number) =>
    ask(t("deck.askLabel.newSlide", { index: at + 1 }), [content.slides[at]?.id ?? slide.id]);

  const describe = (event: SelectedElement): string => {
    const key = elementKey(event);
    if (key) return t(key);
    return event.label.trim() || t("deck.element.other");
  };

  const askElement = (event: SelectedElement) =>
    ask(t("deck.askLabel.element", { index: index + 1, element: describe(event).slice(0, 80) }), [
      slide.id,
      elementTarget(slide.id, event),
    ]);

  const playBuilds = () => {
    setSelection(null);
    setPlaying({ slideId: slide.id, step: 0 });
    frame.current?.replay();
  };

  const handleKey = (key: string, shift: boolean, meta: boolean) => {
    if (meta && key.toLowerCase() === "z" && !readOnly) {
      if (shift) history.redo();
      else history.undo();
      return true;
    }
    if (key === "ArrowDown" || key === "ArrowRight" || key === "PageDown") {
      goTo(index + 1);
      return true;
    }
    if (key === "ArrowUp" || key === "ArrowLeft" || key === "PageUp") {
      goTo(index - 1);
      return true;
    }
    if (key === "Escape" && selected) {
      frame.current?.clear();
      setSelection(null);
      return true;
    }
    if (key === "Enter" && selected?.text && !readOnly) {
      frame.current?.edit(selected.path);
      return true;
    }
    return false;
  };

  const onFrameEvent = (event: HtmlDeckFrameEvent) => {
    if ((event.type === "polen:deck:shown" || event.type === "polen:deck:painted") && pickOnShow) {
      if (event.index === pickOnShow.index) {
        frame.current?.pick(pickOnShow.path);
        setPickOnShow(null);
      }
      return;
    }
    if (event.type === "polen:deck:select") {
      setSelection({ deck: shownDeck, event });
      const base = live.content && !held ? live.snapshot() : null;
      if (base) setHeld({ deck: shownDeck, base });
    } else if (event.type === "polen:deck:deselect") {
      setSelection(null);
      setHeld(null);
    } else if (event.type === "polen:deck:text") {
      const target = shownDeck.slides[event.index];
      if (readOnly || !target || target.html === event.html) return;
      const next = withSlide(shownDeck, target.id, { html: event.html });
      if (!held) {
        history.apply(next);
        return;
      }
      const written = live.changeFrom(held.base, next);
      if (written) setHeld({ deck: next, base: written });
    } else if (event.type === "polen:deck:key") handleKey(event.key, event.shift, event.meta);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("textarea, input, select, [contenteditable]")) return;
    if ((event.key === "Enter" || event.key === " ") && target.closest("button")) return;
    if (handleKey(event.key, event.shiftKey, event.metaKey || event.ctrlKey)) event.preventDefault();
  };

  if (slideStage && !opened) {
    const acts: SlideListProps["acts"] = {
      ...(onAskPolen
        ? {
            ask: (at) => ask(t("deck.askLabel.slide", { index: at + 1 }), [content.slides[at]?.id ?? slide.id]),
            ...(readOnly ? {} : { askNew: askNewSlide }),
          }
        : {}),
      ...(!readOnly || slideComments?.canComment
        ? {
            open: (at) => {
              goTo(at);
              setOpened(true);
            },
          }
        : {}),
    };
    return (
      <slideStage.List
        slides={content.slides.map((item) => ({
          id: item.id,
          title: htmlDeckSlideTitle(item),
          builds: htmlDeckSlideSteps(item.html),
        }))}
        shown={index}
        picture={(at) => {
          const item = content.slides[at];
          return item ? (
            <DeckSlideThumbnail
              css={content.css}
              slide={item}
              assets={assets}
              title={t("deck.slideThumb", { index: at + 1 })}
              className="html-deck-frame"
            />
          ) : null;
        }}
        lifts={false}
        editing={!readOnly}
        people={live.people}
        comments={slideComments}
        focus={commentSlide === null ? null : { slideId: commentSlide, request: commentRequest }}
        acts={acts}
        notes={null}
        problem={null}
        onProblemSeen={() => undefined}
        onUndo={history.undo}
        onSeen={goTo}
      />
    );
  }

  const scale = stage.width / frameWidth;
  const place = selected && scale > 0 ? toolbarPlace(selected.rect, scale, stage) : null;
  const expanded = mode === "expanded";

  const rail = (
    <nav className={`html-deck-rail ${expanded ? "vertical" : "horizontal"}`} aria-label={t("deck.slides")}>
      <ol className="html-deck-rail-list">
        {content.slides.map((item, at) => (
          <SlideThumb
            key={item.id}
            css={content.css}
            slide={item}
            index={at}
            assets={assets}
            selected={at === index}
            people={live.people.filter((person) => person.slideId === item.id)}
            comments={slideComments?.counts.get(item.id) ?? 0}
            onSelect={() => goTo(at)}
          />
        ))}
      </ol>
      {readOnly || !onAskPolen ? null : (
        <button className="btn sm g html-deck-ask-slide" onClick={() => askNewSlide(index)}>
          <SparkleIcon size={14} />
          {t("deck.askNewSlide")}
        </button>
      )}
    </nav>
  );

  return (
    <div ref={ref} className={`html-deck-editor ${mode}`} role="region" aria-label={title} onKeyDown={onKeyDown}>
      {slideStage ? <slideStage.Open onDone={() => setOpened(false)} /> : null}
      {expanded ? rail : null}
      <div className="html-deck-stage">
        <div className="html-deck-slidebar">
          <span className="html-deck-count">
            {t("deck.slideOf", { index: index + 1, total: content.slides.length })}
          </span>
          {steps > 0 ? (
            <span className="chip">
              <StackIcon size={14} />
              {plural("deck.builds", steps)}
            </span>
          ) : null}
          <button className="btn sm g" title={t("deck.playBuildsHelp")} onClick={playBuilds}>
            <PlayCircleIcon size={15} />
            <span className="label-wide">{t("deck.playBuilds")}</span>
          </button>
          <span className="sp" />
          {readOnly ? null : (
            <button
              className="ib"
              disabled={!history.canUndo}
              aria-label={t("deck.undo")}
              title={t("deck.undo")}
              onClick={history.undo}
            >
              <ArrowUUpLeftIcon size={16} />
            </button>
          )}
          {onAskPolen ? (
            <button className="chip s" onClick={askSlide}>
              <SparkleIcon size={14} />
              {t("deck.askSlide", { index: index + 1 })}
            </button>
          ) : null}
        </div>
        <div className="html-deck-canvas" ref={stage.ref} title={readOnly ? undefined : t("deck.editHint")}>
          <DeckFrame
            deck={shownDeck}
            view={view}
            assets={assets}
            title={t("deck.slideOf", { index: index + 1, total: content.slides.length })}
            className="html-deck-frame"
            onEvent={onFrameEvent}
            handle={frame}
          />
          {commentMark?.initials && commentPath && selected?.path === commentPath && scale > 0 ? (
            <span
              className="deck-comment-pin"
              aria-hidden="true"
              style={{ left: (selected.rect.x + selected.rect.w) * scale, top: selected.rect.y * scale }}
            >
              {commentMark.initials}
            </span>
          ) : null}
          {selected && place ? (
            <div className="html-deck-element-toolbar" role="toolbar" style={place}>
              <span className="html-deck-element-label">{describe(selected)}</span>
              <span className="html-deck-tool-sep" />
              {selected.text && !readOnly ? (
                <button className="html-deck-tool" onClick={() => frame.current?.edit(selected.path)}>
                  <CursorTextIcon size={14} />
                  {t("deck.editText")}
                </button>
              ) : null}
              {onAskPolen ? (
                <button className="html-deck-tool ask" onClick={() => askElement(selected)}>
                  <SparkleIcon size={14} />
                  {t("deck.askElement")}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {readOnly && !slide.notes ? null : (
          <SpeakerNotes
            slide={slide}
            readOnly={readOnly}
            onCommit={(notes) => history.apply(withSlide(content, slide.id, { notes }))}
          />
        )}
      </div>
      {expanded ? null : rail}
    </div>
  );
}
