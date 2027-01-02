import { CaretLeftIcon, CaretRightIcon, ListIcon, XIcon } from "@phosphor-icons/react";
import { CornersOutIcon } from "../../components/icons.tsx";
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { useScreenAwake } from "../../lib/screen-awake.ts";
import { PresenterNotes, useElapsed } from "../../screens/slides/presenter-parts.tsx";
import { PresenterViewContext, type PresenterViewProps } from "../../screens/slides/slide-stage.ts";
import { holdPhone } from "../phone-screens.ts";
import { feel } from "../touch.ts";
import { slideTurn } from "./slide-turn.ts";
import "./presenter-view.css";

const lyingQuery = "(orientation: landscape)";
const barMs = 2_500;

function subscribeLying(onChange: () => void): () => void {
  const media = window.matchMedia(lyingQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function useLying(): boolean {
  return useSyncExternalStore(
    subscribeLying,
    () => window.matchMedia(lyingQuery).matches,
    () => false,
  );
}

function AllSlides({
  pictures,
  current,
  onPick,
  onClose,
}: Pick<PresenterViewProps, "pictures" | "current"> & { onPick: (index: number) => void; onClose: () => void }) {
  const { t, number } = useI18n();
  return (
    <div className="ph-show-all" role="dialog" aria-label={t("slides.present.allSlides")}>
      <header className="ph-show-top">
        <h2 className="ph-show-name">{t("slides.present.allSlides")}</h2>
        <button type="button" className="ph-show-round" aria-label={t("common.close")} onClick={onClose}>
          <XIcon size={20} weight="bold" aria-hidden="true" />
        </button>
      </header>
      <ol className="ph-show-grid">
        {pictures.map(({ id, picture }, index) => (
          <li key={id} data-current={index === current || undefined}>
            <div className="ph-show-thumb">
              {picture}
              <button
                type="button"
                aria-label={t("deck.slideThumb", { index: index + 1 })}
                aria-current={index === current ? "true" : undefined}
                onClick={() => {
                  feel("pick");
                  onPick(index);
                }}
              />
            </div>
            <span className="num" aria-hidden="true">
              {number(index + 1)}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function PhoneStage({ children }: { children: ReactNode }) {
  return <PresenterViewContext.Provider value={PhonePresenter}>{children}</PresenterViewContext.Provider>;
}

export function PhonePresenter({
  current,
  total,
  step,
  steps,
  notes,
  slide,
  upcoming,
  nextLabel,
  canGoBack,
  canGoOn,
  blank,
  pictures,
  run,
  onExit,
}: PresenterViewProps) {
  const { t, number } = useI18n();
  const lying = useLying();
  const elapsed = useElapsed(true);
  const [alone, setAlone] = useState(false);
  const [bar, setBar] = useState(false);
  const [all, setAll] = useState(false);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const whole = lying || alone;
  useScreenAwake(true);
  useEffect(() => holdPhone(), []);
  useEffect(() => {
    if (!bar) return;
    const timer = window.setTimeout(() => setBar(false), barMs);
    return () => window.clearTimeout(timer);
  }, [bar]);

  const turn = (way: "next" | "previous") => {
    if (way === "next" ? !canGoOn : !canGoBack) return;
    feel("pick");
    run({ type: way });
  };
  const lift = (event: PointerEvent<HTMLElement>) => {
    const from = start.current;
    start.current = null;
    if (!from || from.id !== event.pointerId) return;
    const way = slideTurn({ dx: event.clientX - from.x, dy: event.clientY - from.y, turned: alone && !lying });
    if (way) turn(way);
    else if (whole) setBar((shown) => !shown);
  };
  const place = t("slides.present.slideOf", { current: current + 1, total });
  const at = steps > 0 ? `${place}, ${t("deck.present.build", { current: step, total: steps })}` : place;

  return (
    <div className="ph-show" data-whole={whole || undefined} data-turned={(alone && !lying) || undefined}>
      <p className="sr-only" aria-live="polite">
        {at}
      </p>
      <header className="ph-show-top">
        <button
          type="button"
          className="ph-show-round"
          aria-label={t("slides.present.endShow")}
          onClick={() => {
            feel("tap");
            onExit();
          }}
        >
          <XIcon size={20} weight="bold" aria-hidden="true" />
        </button>
        <span className="ph-grow" />
        <button
          type="button"
          className="ph-show-round"
          aria-label={t("phoneScreens.slides.slideOnly")}
          onClick={() => {
            feel("tap");
            setAlone(true);
            setBar(true);
          }}
        >
          <CornersOutIcon size={20} weight="bold" aria-hidden="true" />
        </button>
        <span className="ph-show-pill num" role="timer" aria-label={`${elapsed} ${t("slides.present.elapsed")}`}>
          {elapsed}
        </span>
        <button
          type="button"
          className="ph-show-pill num"
          aria-label={`${place}. ${t("slides.present.allSlides")}`}
          onClick={() => {
            feel("tap");
            setAll(true);
          }}
        >
          {t("phoneScreens.slides.place", { current: number(current + 1), total: number(total) })}
          <ListIcon size={18} weight="bold" aria-hidden="true" />
        </button>
      </header>
      <div className="ph-show-slide">
        <div className="ph-show-picture" data-blank={blank || undefined}>
          {slide}
        </div>
        <div
          className="ph-show-touch"
          onPointerDown={(event) => {
            start.current = event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
          }}
          onPointerUp={lift}
          onPointerCancel={() => {
            start.current = null;
          }}
        />
      </div>
      <section className="ph-show-notes" aria-label={t("slides.present.notes")}>
        <h2>{t("slides.present.notes")}</h2>
        <PresenterNotes text={notes} />
      </section>
      <div className="ph-show-after">
        {upcoming ? (
          <>
            <span>{t("phoneScreens.slides.after")}</span>
            <div className="ph-show-small">{upcoming.picture}</div>
            <span className="ph-cut">{upcoming.title}</span>
          </>
        ) : (
          <span>{t("slides.present.lastSlide")}</span>
        )}
      </div>
      <footer className="ph-show-acts">
        <button
          type="button"
          className="ph-show-round big"
          aria-label={t("slides.present.previous")}
          disabled={!canGoBack}
          onClick={() => turn("previous")}
        >
          <CaretLeftIcon size={22} weight="bold" aria-hidden="true" />
        </button>
        <button type="button" className="ph-show-next" disabled={!canGoOn} onClick={() => turn("next")}>
          {nextLabel}
          <CaretRightIcon size={20} weight="bold" aria-hidden="true" />
        </button>
      </footer>
      {whole ? (
        <button
          type="button"
          className="ph-show-round ph-show-back"
          data-visible={bar}
          aria-label={t(lying ? "slides.present.endShow" : "phoneScreens.slides.withNotes")}
          onFocus={() => setBar(true)}
          onClick={() => {
            feel("tap");
            if (lying) onExit();
            else setAlone(false);
          }}
        >
          <XIcon size={20} weight="bold" aria-hidden="true" />
        </button>
      ) : null}
      {all ? (
        <AllSlides
          pictures={pictures}
          current={current}
          onPick={(index) => {
            run({ type: "goto", index });
            setAll(false);
          }}
          onClose={() => {
            feel("tap");
            setAll(false);
          }}
        />
      ) : null}
    </div>
  );
}
