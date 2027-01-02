import { CaretLeftIcon, CaretRightIcon, MonitorIcon, PresentationIcon, XIcon } from "@phosphor-icons/react";
import { AppsIcon } from "../../components/icons.tsx";
import { deckSlideTitle, type Deck } from "@polen/shared";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../lib/i18n.tsx";
import { presenterKeyAction, type PresenterAction } from "./presenter-keys.ts";
import { PresenterNotes, useElapsed } from "./presenter-parts.tsx";
import { PresenterViewContext } from "./slide-stage.ts";
import { SlideCanvas } from "./slide-canvas.tsx";
import { prefersReducedMotion, slideChange, transitionMilliseconds, type SlideChange } from "./transitions.ts";

function Stage({
  deck,
  index,
  change,
  label,
}: {
  deck: Deck;
  index: number;
  change: SlideChange | null;
  label: string;
}) {
  return (
    <div className="deck-present-frame" data-transition={change?.transition} data-direction={change?.direction}>
      {change ? (
        <div key={`out-${change.from}`} className="deck-present-layer out" aria-hidden="true">
          <SlideCanvas deck={deck} index={change.from} />
        </div>
      ) : null}
      <div key={index} className="deck-present-layer in">
        <SlideCanvas deck={deck} index={index} label={label} />
      </div>
    </div>
  );
}

function SlideGrid({ deck, current, onPick }: { deck: Deck; current: number; onPick: (index: number) => void }) {
  const { t } = useI18n();
  return (
    <div className="deck-grid" role="dialog" aria-label={t("slides.present.allSlides")}>
      <div className="deck-grid-list">
        {deck.slides.map((slide, index) => (
          <button
            key={slide.id}
            className={`deck-grid-item${index === current ? " on" : ""}`}
            onClick={() => onPick(index)}
            aria-current={index === current ? "true" : undefined}
          >
            <SlideCanvas deck={deck} index={index} />
            <span>{index + 1}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function DeckPresenter({
  deck,
  startIndex,
  onClose,
  managed = false,
}: {
  deck: Deck;
  startIndex: number;
  onClose: (index: number) => void;
  managed?: boolean;
}) {
  const { t } = useI18n();
  const View = useContext(PresenterViewContext);
  const last = deck.slides.length - 1;
  const [index, setIndex] = useState(() => Math.min(Math.max(0, startIndex), last));
  const [presenter, setPresenter] = useState(false);
  const [grid, setGrid] = useState(false);
  const [blank, setBlank] = useState(false);
  const [controls, setControls] = useState(true);
  const [change, setChange] = useState<SlideChange | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const indexRef = useRef(index);
  const typed = useRef("");
  const enteredFullscreen = useRef(false);
  const elapsed = useElapsed(presenter);

  const onCloseRef = useRef(onClose);

  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const close = useCallback(() => onCloseRef.current(indexRef.current), []);
  const go = useCallback(
    (next: number) => {
      const target = Math.min(Math.max(0, next), last);
      const from = indexRef.current;
      if (target === from) return;
      indexRef.current = target;
      setChange(slideChange(deck, from, target, prefersReducedMotion()));
      setIndex(target);
    },
    [deck, last],
  );

  useEffect(() => {
    if (!change) return;
    const timer = window.setTimeout(() => setChange(null), transitionMilliseconds + 50);
    return () => window.clearTimeout(timer);
  }, [change]);

  useEffect(() => {
    const element = root.current;
    element?.focus();
    if (managed) return;
    const onFullscreen = () => {
      if (document.fullscreenElement === element) enteredFullscreen.current = true;
      else if (enteredFullscreen.current) close();
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    element?.requestFullscreen?.().catch(() => undefined);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      if (document.fullscreenElement === element) void document.exitFullscreen().catch(() => undefined);
    };
  }, [close, managed]);

  useEffect(() => {
    if (!controls) return;
    const timer = window.setTimeout(() => setControls(false), 2500);
    return () => window.clearTimeout(timer);
  }, [controls, index]);

  const run = useCallback(
    (action: PresenterAction) => {
      switch (action.type) {
        case "next":
          setBlank(false);
          go(indexRef.current + 1);
          break;
        case "previous":
          setBlank(false);
          go(indexRef.current - 1);
          break;
        case "first":
          go(0);
          break;
        case "last":
          go(last);
          break;
        case "goto":
          go(action.index);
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
          else if (!managed) close();
          break;
      }
    },
    [go, last, close, grid, managed],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const result = presenterKeyAction(event.key, typed.current);
      typed.current = result.typed;
      if (!result.action) return;
      event.preventDefault();
      run(result.action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run]);

  const slide = deck.slides[index];
  const counter = t("slides.present.counter", { current: index + 1, total: deck.slides.length });

  const following = deck.slides[index + 1];
  const view = View ? (
    <View
      current={index}
      total={deck.slides.length}
      step={0}
      steps={0}
      notes={slide?.notes ?? ""}
      slide={<Stage deck={deck} index={index} change={change} label={counter} />}
      upcoming={
        following ? { picture: <SlideCanvas deck={deck} index={index + 1} />, title: deckSlideTitle(following) } : null
      }
      nextLabel={t("slides.present.next")}
      canGoBack={index > 0}
      canGoOn={index < last}
      blank={blank}
      pictures={deck.slides.map((item, at) => ({ id: item.id, picture: <SlideCanvas deck={deck} index={at} /> }))}
      run={run}
      onExit={close}
    />
  ) : (
    <div
      ref={root}
      className={`deck-present${controls ? "" : " idle"}`}
      tabIndex={-1}
      onMouseMove={() => setControls(true)}
    >
      <p className="sr-only" aria-live="polite">
        {t("slides.present.slideOf", { current: index + 1, total: deck.slides.length })}
      </p>
      {presenter ? (
        <div className="deck-presenter">
          <header className="deck-presenter-top">
            <span className="deck-presenter-clock">{elapsed}</span>
            <span className="deck-presenter-dim">{t("slides.present.elapsed")}</span>
            <span className="deck-presenter-dim">
              {t("slides.present.slideOf", { current: index + 1, total: deck.slides.length })}
            </span>
            <span className="sp" />
            <button className="deck-present-btn" onClick={() => setPresenter(false)}>
              <MonitorIcon size={16} />
              {t("slides.present.audienceView")}
            </button>
            <button className="deck-present-btn" onClick={close}>
              <XIcon size={16} />
              {t("slides.present.endShow")}
            </button>
          </header>
          <div className="deck-presenter-body">
            <section className="deck-presenter-now">
              <span className="deck-presenter-label">{t("slides.present.now")}</span>
              <div className="deck-presenter-current">
                <SlideCanvas deck={deck} index={index} label={counter} />
              </div>
              <div className="deck-presenter-actions">
                <button
                  className="deck-present-btn"
                  onClick={() => go(index - 1)}
                  disabled={index === 0}
                  aria-label={t("slides.present.previous")}
                >
                  <CaretLeftIcon size={16} />
                </button>
                <button className="deck-present-btn" onClick={() => go(index + 1)} disabled={index === last}>
                  <CaretRightIcon size={16} />
                  {t("slides.present.nextShort")}
                </button>
                <button className="deck-present-btn" onClick={() => setGrid(true)}>
                  <AppsIcon size={16} />
                  {t("slides.present.allSlides")}
                </button>
              </div>
            </section>
            <aside className="deck-presenter-side">
              <span className="deck-presenter-label">{t("slides.present.upNext")}</span>
              <div className="deck-presenter-next">
                {index < last ? (
                  <SlideCanvas deck={deck} index={index + 1} />
                ) : (
                  <p className="deck-presenter-end">{t("slides.present.lastSlide")}</p>
                )}
              </div>
              <span className="deck-presenter-label">{t("slides.present.notes")}</span>
              <div className="deck-presenter-notes">
                <PresenterNotes text={slide?.notes ?? ""} />
              </div>
            </aside>
          </div>
        </div>
      ) : (
        <>
          <div className="deck-present-stage" onClick={() => go(index + 1)}>
            {blank ? (
              <div className="deck-present-blank" aria-label={t("slides.present.blank")} />
            ) : (
              <Stage deck={deck} index={index} change={change} label={counter} />
            )}
          </div>
          <div className="deck-present-bar" role="toolbar" aria-label={t("slides.present.keys")}>
            <button
              className="deck-present-ib"
              onClick={() => go(index - 1)}
              disabled={index === 0}
              aria-label={t("slides.present.previous")}
              title={t("slides.present.previous")}
            >
              <CaretLeftIcon size={16} />
            </button>
            <span className="deck-present-count">{counter}</span>
            <button
              className="deck-present-ib"
              onClick={() => go(index + 1)}
              disabled={index === last}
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
            <button className="deck-present-btn" onClick={close}>
              <XIcon size={16} />
              {t("slides.present.exit")}
              <kbd>Esc</kbd>
            </button>
          </div>
        </>
      )}
      {grid ? (
        <SlideGrid
          deck={deck}
          current={index}
          onPick={(picked) => {
            go(picked);
            setGrid(false);
          }}
        />
      ) : null}
    </div>
  );
  return managed ? view : createPortal(view, document.body);
}
