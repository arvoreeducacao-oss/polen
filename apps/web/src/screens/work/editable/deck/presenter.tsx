import { CaretLeftIcon, CaretRightIcon, MonitorIcon, PresentationIcon, StackIcon, XIcon } from "@phosphor-icons/react";
import { AppsIcon } from "../../../../components/icons.tsx";
import { htmlDeckSlideTitle, type HtmlDeck, type HtmlDeckFrameEvent } from "@polen/shared";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { DeckFrame, useDeckAssets, type DeckFrameView } from "../../../deck/deck-frame.tsx";
import {
  jumpPosition,
  nextPosition,
  previousPosition,
  slideSteps,
  startPosition,
  type DeckMove,
  type DeckPosition,
} from "../../../deck/deck-navigation.ts";
import { DeckSlideThumbnail } from "../../../deck/deck-thumbnail.tsx";
import { presenterKeyAction, type PresenterAction } from "../../../slides/presenter-keys.ts";
import { PresenterNotes, useElapsed } from "../../../slides/presenter-parts.tsx";
import { PresenterViewContext } from "../../../slides/slide-stage.ts";
import { prefersReducedMotion } from "../../../slides/transitions.ts";
import "../../../slides/slides.css";
import type { EditablePresenterProps } from "../kind-view.tsx";
import "./deck.css";

const idleMilliseconds = 2500;

type PickMove = (deck: HtmlDeck, at: DeckPosition, reducedMotion: boolean) => DeckMove | null;

export function clampMove(deck: HtmlDeck, move: DeckMove): DeckMove {
  const index = Math.min(move.index, deck.slides.length - 1);
  return { ...move, index, step: Math.min(move.step, slideSteps(deck, index)) };
}

function BuildDots({ step, steps }: { step: number; steps: number }) {
  if (steps === 0) return null;
  return (
    <span className="html-deck-build-dots" aria-hidden="true">
      {Array.from({ length: steps }, (_, at) => (
        <span key={at} className={at < step ? "on" : undefined} />
      ))}
    </span>
  );
}

export default function HtmlDeckPresenter({ content, startTarget, onExit }: EditablePresenterProps<HtmlDeck>) {
  const { t } = useI18n();
  const View = useContext(PresenterViewContext);
  const assets = useDeckAssets(content);
  const [stored, setMove] = useState<DeckMove>(() => startPosition(content, startTarget));
  const move = clampMove(content, stored);
  const [presenter, setPresenter] = useState(false);
  const [grid, setGrid] = useState(false);
  const [blank, setBlank] = useState(false);
  const [controls, setControls] = useState(true);
  const moveRef = useRef(move);
  const exitRef = useRef(onExit);
  const typed = useRef("");
  const elapsed = useElapsed(presenter);

  useEffect(() => {
    moveRef.current = move;
    exitRef.current = onExit;
  });

  const go = useCallback(
    (pick: PickMove) => {
      const next = pick(content, moveRef.current, prefersReducedMotion());
      if (!next) return;
      moveRef.current = next;
      setMove(next);
      setBlank(false);
    },
    [content],
  );

  const run = useCallback(
    (action: PresenterAction, fromFrame: boolean) => {
      switch (action.type) {
        case "next":
          go(nextPosition);
          break;
        case "previous":
          go(previousPosition);
          break;
        case "first":
          go((deck, at, reduced) => jumpPosition(deck, at, 0, reduced));
          break;
        case "last":
          go((deck, at, reduced) => jumpPosition(deck, at, deck.slides.length - 1, reduced));
          break;
        case "goto":
          go((deck, at, reduced) => jumpPosition(deck, at, action.index, reduced));
          break;
        case "presenter":
          setPresenter((value) => !value);
          break;
        case "grid":
          setGrid((value) => !value);
          break;
        case "blank":
          setBlank((value) => !value);
          break;
        case "escape":
          if (grid) setGrid(false);
          else if (fromFrame) exitRef.current();
          break;
      }
    },
    [go, grid],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const result = presenterKeyAction(event.key, typed.current);
      typed.current = result.typed;
      if (!result.action) return;
      event.preventDefault();
      run(result.action, false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run]);

  useEffect(() => {
    if (!controls) return;
    const timer = window.setTimeout(() => setControls(false), idleMilliseconds);
    return () => window.clearTimeout(timer);
  }, [controls, move.index, move.step]);

  const onFrameEvent = (event: HtmlDeckFrameEvent) => {
    if (event.type === "polen:deck:click") run({ type: "next" }, true);
    else if (event.type === "polen:deck:key" && !event.meta) {
      const result = presenterKeyAction(event.key, typed.current);
      typed.current = result.typed;
      if (result.action) run(result.action, true);
    }
  };

  const view = useMemo<DeckFrameView>(
    () => ({
      index: move.index,
      step: move.step,
      play: move.play,
      mode: "present",
      editable: false,
      badges: false,
      transition: move.transition,
    }),
    [move.index, move.step, move.play, move.transition],
  );

  const reduced = prefersReducedMotion();
  const upcoming = nextPosition(content, move, true);
  const previous = previousPosition(content, move, reduced);
  const upcomingIndex = upcoming ? upcoming.index : -1;
  const upcomingStep = upcoming ? upcoming.step : 0;
  const upcomingView = useMemo<DeckFrameView | null>(
    () =>
      upcomingIndex >= 0
        ? {
            index: upcomingIndex,
            step: upcomingStep,
            play: false,
            mode: "slide",
            editable: false,
            badges: false,
            transition: null,
          }
        : null,
    [upcomingIndex, upcomingStep],
  );
  const steps = slideSteps(content, move.index);
  const slide = content.slides[move.index];
  const total = content.slides.length;
  const counter = t("slides.present.counter", { current: move.index + 1, total });
  const slideOf = t("slides.present.slideOf", { current: move.index + 1, total });
  const nextLabel = move.step < steps ? t("deck.present.nextBuild") : t("slides.present.nextShort");
  const upcomingLabel = !upcoming
    ? t("slides.present.upNext")
    : upcoming.index === move.index
      ? t("deck.present.upNextBuild", { current: upcoming.step, total: steps })
      : t("deck.present.upNextSlide");

  const drawing = (
    <DeckFrame
      deck={content}
      view={view}
      assets={assets}
      title={slideOf}
      className="html-deck-frame"
      onEvent={onFrameEvent}
    />
  );
  const upcomingDrawing = upcomingView ? (
    <DeckFrame
      deck={content}
      view={upcomingView}
      assets={assets}
      title={upcomingLabel}
      className="html-deck-frame"
      thumbnail
    />
  ) : null;
  const pictureOf = (index: number) => {
    const item = content.slides[index];
    return item ? (
      <DeckSlideThumbnail
        css={content.css}
        slide={item}
        assets={assets}
        title={t("deck.slideThumb", { index: index + 1 })}
        className="html-deck-frame"
      />
    ) : null;
  };
  const following = upcoming ? content.slides[upcoming.index] : undefined;

  if (View)
    return (
      <View
        current={move.index}
        total={total}
        step={move.step}
        steps={steps}
        notes={slide?.notes ?? ""}
        slide={drawing}
        upcoming={
          upcomingDrawing && following
            ? {
                picture: upcomingDrawing,
                title: upcoming?.index === move.index ? upcomingLabel : htmlDeckSlideTitle(following),
              }
            : null
        }
        nextLabel={move.step < steps ? nextLabel : t("slides.present.next")}
        canGoBack={previous !== null}
        canGoOn={upcoming !== null}
        blank={blank}
        pictures={content.slides.map((item, index) => ({ id: item.id, picture: pictureOf(index) }))}
        run={(action) => run(action, false)}
        onExit={onExit}
      />
    );

  const frame = (className: string) => (
    <div className={className}>
      {drawing}
      <div className="html-deck-present-catcher" onClick={() => run({ type: "next" }, false)} />
    </div>
  );

  return (
    <div className={`deck-present${controls ? "" : " idle"}`} onMouseMove={() => setControls(true)}>
      <p className="sr-only" aria-live="polite">
        {steps > 0 ? `${slideOf}, ${t("deck.present.build", { current: move.step, total: steps })}` : slideOf}
      </p>
      {presenter ? (
        <div className="deck-presenter">
          <header className="deck-presenter-top">
            <span className="deck-presenter-clock">{elapsed}</span>
            <span className="deck-presenter-dim">{t("slides.present.elapsed")}</span>
            <span className="deck-presenter-dim">{slideOf}</span>
            {steps > 0 ? (
              <span className="html-deck-build-pill">
                <StackIcon size={13} />
                {t("deck.present.build", { current: move.step, total: steps })}
              </span>
            ) : null}
            <span className="sp" />
            <button className="deck-present-btn" onClick={() => setPresenter(false)}>
              <MonitorIcon size={16} />
              {t("slides.present.audienceView")}
            </button>
            <button className="deck-present-btn" onClick={() => onExit()}>
              <XIcon size={16} />
              {t("slides.present.endShow")}
            </button>
          </header>
          <div className="deck-presenter-body">
            <section className="deck-presenter-now">
              <span className="deck-presenter-label">{t("slides.present.now")}</span>
              {frame("deck-presenter-current html-deck-present-slide")}
              <div className="deck-presenter-actions">
                <button
                  className="deck-present-btn"
                  onClick={() => run({ type: "previous" }, false)}
                  disabled={!previous}
                  aria-label={t("slides.present.previous")}
                >
                  <CaretLeftIcon size={16} />
                </button>
                <button className="deck-present-btn" onClick={() => run({ type: "next" }, false)} disabled={!upcoming}>
                  <CaretRightIcon size={16} />
                  {nextLabel}
                </button>
                <button className="deck-present-btn" onClick={() => setGrid(true)}>
                  <AppsIcon size={16} />
                  {t("slides.present.allSlides")}
                </button>
                <BuildDots step={move.step} steps={steps} />
              </div>
            </section>
            <aside className="deck-presenter-side">
              <span className="deck-presenter-label">{upcomingLabel}</span>
              {upcomingDrawing ? (
                <div className="deck-presenter-next html-deck-present-slide">{upcomingDrawing}</div>
              ) : (
                <p className="deck-presenter-end">{t("slides.present.lastSlide")}</p>
              )}
              <span className="deck-presenter-label">{t("slides.present.notes")}</span>
              <div className="deck-presenter-notes">
                <PresenterNotes text={slide?.notes ?? ""} />
              </div>
            </aside>
          </div>
        </div>
      ) : (
        <>
          <div className="deck-present-stage">
            {blank ? (
              <div
                className="deck-present-blank"
                aria-label={t("slides.present.blank")}
                onClick={() => run({ type: "next" }, false)}
              />
            ) : null}
            {frame(`html-deck-present-slide${blank ? " html-deck-blanked" : ""}`)}
          </div>
          <div className="deck-present-bar" role="toolbar" aria-label={t("slides.present.keys")}>
            <button
              className="deck-present-ib"
              onClick={() => run({ type: "previous" }, false)}
              disabled={!previous}
              aria-label={t("slides.present.previous")}
              title={t("slides.present.previous")}
            >
              <CaretLeftIcon size={16} />
            </button>
            <span className="deck-present-count">{counter}</span>
            <button
              className="deck-present-ib"
              onClick={() => run({ type: "next" }, false)}
              disabled={!upcoming}
              aria-label={t("slides.present.next")}
              title={t("slides.present.next")}
            >
              <CaretRightIcon size={16} />
            </button>
            <span className="deck-present-sep" />
            <button className="deck-present-btn" onClick={() => setPresenter(true)}>
              <PresentationIcon size={16} />
              {t("slides.present.presenterView")}
              <kbd>P</kbd>
            </button>
            <button className="deck-present-btn" onClick={() => setGrid(true)}>
              <AppsIcon size={16} />
              {t("slides.present.allSlides")}
              <kbd>G</kbd>
            </button>
            <span className="deck-present-sep" />
            <button className="deck-present-btn" onClick={() => onExit()}>
              <XIcon size={16} />
              {t("slides.present.exit")}
              <kbd>Esc</kbd>
            </button>
          </div>
        </>
      )}
      {grid ? (
        <div className="deck-grid" role="dialog" aria-label={t("slides.present.allSlides")}>
          <ol className="deck-grid-list html-deck-grid-list">
            {content.slides.map((item, index) => {
              const label = t("deck.slideThumb", { index: index + 1 });
              return (
                <li key={item.id} className={`html-deck-grid-item${index === move.index ? " on" : ""}`}>
                  <div className="html-deck-grid-slide">
                    {pictureOf(index)}
                    <button
                      className="html-deck-thumb-button"
                      aria-label={label}
                      aria-current={index === move.index ? "true" : undefined}
                      onClick={() => {
                        run({ type: "goto", index }, false);
                        setGrid(false);
                      }}
                    />
                  </div>
                  <span>{index + 1}</span>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
