import { designFrameLinks, type Design, type DesignFrame, type HtmlDeckFrameEvent } from "@polen/shared";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { ArrowCounterClockwiseIcon, CornersOutIcon, HandPointingIcon } from "../../../../components/icons.tsx";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { DeckFrame, type DeckFrameAssets, type DeckFrameView } from "../../../deck/deck-frame.tsx";
import { LinkedPrototype } from "../../../drive/linked-prototype.tsx";
import { useFramePainted } from "../../../deck/frame-painted.ts";
import { designDeck } from "./frames.ts";
import {
  playBack,
  playCurrent,
  playDevice,
  playFit,
  playFollow,
  playScreen,
  playStep,
  playUnder,
  type PlayState,
} from "./play.ts";
import { PrototypeSelect, usePrototypeName } from "./prototype-select.tsx";
import { flowOfFrame, type PrototypeChoice } from "./prototypes.ts";
import { useElementSize } from "./use-element-size.ts";

const hintTime = 2400;

export function PrototypePlayer({
  design,
  assets,
  startId: firstId,
  choices,
  choice,
  onChoose,
  picture,
  onExit,
}: {
  design: Design;
  assets: DeckFrameAssets;
  startId: string;
  choices: readonly PrototypeChoice[];
  choice: PrototypeChoice | null;
  onChoose: (choice: PrototypeChoice) => void;
  picture?: (frame: DesignFrame) => ReactNode;
  onExit: () => void;
}) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const { painted, notice } = useFramePainted();
  const area = useElementSize();
  const [startId, setStartId] = useState(firstId);
  const [round, setRound] = useState(0);
  const [state, setState] = useState<PlayState>({ trail: [firstId] });
  const [direction, setDirection] = useState<"forward" | "backward">("forward");
  const [hint, setHint] = useState(0);
  const page = choice?.kind === "page" ? choice : null;
  const current = playCurrent(design, state);
  const index = current ? design.frames.indexOf(current) : 0;
  const deck = useMemo(() => designDeck(design), [design]);
  const heights = useMemo(() => design.frames.map((frame) => frame.height), [design.frames]);
  const under = useMemo(() => playUnder(design, state), [design, state]);
  const links = current ? designFrameLinks(current.html).length : 0;
  const nameOf = usePrototypeName();
  const ids = useMemo(() => {
    const flow =
      choices.length > 1 && choice?.kind === "flow" && current && choice.frames.has(current.id) ? choice : null;
    return design.frames.filter((frame) => !flow || flow.frames.has(frame.id)).map((frame) => frame.id);
  }, [design.frames, choices.length, choice, current]);
  const place = current ? ids.indexOf(current.id) : 0;

  useEffect(() => {
    root.current?.focus();
  }, []);

  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(0), hintTime);
    return () => clearTimeout(timer);
  }, [hint]);

  const view = useMemo<DeckFrameView>(
    () => ({
      index,
      step: 0,
      play: true,
      mode: "present",
      editable: false,
      badges: false,
      transition: { name: "fade", direction },
      under,
    }),
    [index, direction, under],
  );

  const exit = () => {
    if (document.fullscreenElement === root.current) void document.exitFullscreen().catch(() => undefined);
    onExit();
  };

  const go = (next: PlayState, way: "forward" | "backward") => {
    setDirection(way);
    setState(next);
    const flow = flowOfFrame(choices, next.trail.at(-1) ?? null);
    if (!flow || flow.id === choice?.id) return;
    setStartId(flow.start);
    onChoose(flow);
  };

  const step = (by: 1 | -1) => go(playStep(state, ids, by), by === 1 ? "forward" : "backward");

  const restart = () => {
    if (page) setRound((value) => value + 1);
    else go({ trail: [startId] }, "backward");
  };

  const choose = (next: PrototypeChoice) => {
    if (next.kind === "flow") {
      setStartId(next.start);
      go({ trail: [next.start] }, "forward");
    }
    setHint(0);
    onChoose(next);
  };

  const handleKey = (key: string): boolean => {
    if (key === "Escape") {
      exit();
      return true;
    }
    if (page) return false;
    if (key === "Backspace") {
      go(playBack(state), "backward");
      return true;
    }
    if (key === "ArrowLeft" || key === "ArrowRight") {
      step(key === "ArrowRight" ? 1 : -1);
      return true;
    }
    if (key.toLowerCase() === "r") {
      restart();
      return true;
    }
    return false;
  };

  const onEvent = (event: HtmlDeckFrameEvent) => {
    notice(event);
    if (event.type === "polen:deck:click") {
      if (event.link) go(playFollow(design, state, event.link), "forward");
      else setHint(Date.now());
    } else if (event.type === "polen:deck:close") go(playBack(state), "backward");
    else if (event.type === "polen:deck:key") handleKey(event.key);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    if (handleKey(event.key)) event.preventDefault();
  };

  const frameSize = useMemo(() => (current ? playScreen(current) : undefined), [current]);
  const size = frameSize ? playFit(frameSize, area) : { width: 0, height: 0 };
  const device = current ? playDevice(current) : "custom";

  return (
    <div
      ref={root}
      className="design-player"
      role="region"
      aria-label={t("design.play")}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="design-player-bar">
        <div className="design-player-name">
          {choices.length > 1 && choice ? (
            <PrototypeSelect choices={choices} value={choice} onChoose={choose} />
          ) : (
            <span className="design-prototype-name">{choice ? nameOf(choice) : current?.name}</span>
          )}
        </div>
        <div className="design-player-actions">
          <button
            className="design-player-button"
            title={t("design.play.fullScreen")}
            aria-label={t("design.play.fullScreen")}
            onClick={() => void root.current?.requestFullscreen?.().catch(() => undefined)}
          >
            <CornersOutIcon size={16} />
          </button>
          <button className="design-player-button" onClick={exit}>
            {t("design.play.exit")}
            <span className="kbd">Esc</span>
          </button>
        </div>
      </div>
      <div className="design-player-stage" ref={area.ref}>
        {page ? <LinkedPrototype key={`${page.id}:${round}`} itemId={page.id} name={page.name} /> : null}
        {!page && current && size.width > 0 ? (
          <div className={`design-player-screen ${device}`} style={{ width: size.width, height: size.height }}>
            {painted ? null : picture?.(current)}
            <DeckFrame
              deck={deck}
              view={view}
              assets={assets}
              title={current.name}
              size={frameSize}
              heights={heights}
              className={`design-player-frame${painted ? "" : " waiting"}`}
              onEvent={onEvent}
            />
          </div>
        ) : null}
        {!page && (hint || links === 0) ? (
          <span className="design-player-hint" role="status">
            <HandPointingIcon size={15} />
            {links === 0 ? t("design.play.noLinks") : t("design.play.hint")}
          </span>
        ) : null}
      </div>
      <div className={`design-player-foot${page ? " under-page" : ""}`}>
        {page || !current ? null : (
          <div className="design-player-steps">
            <button
              type="button"
              title={t("design.play.back")}
              aria-label={t("design.play.back")}
              disabled={state.trail.length <= 1 && place <= 0}
              onClick={() => step(-1)}
            >
              <CaretLeftIcon size={16} />
            </button>
            <span
              className="design-player-place"
              role="status"
              aria-label={`${current.name}, ${t("design.play.position", { index: place + 1, total: ids.length })}`}
            >
              {t("design.play.position", { index: place + 1, total: ids.length })}
            </span>
            <button
              type="button"
              title={t("design.play.next")}
              aria-label={t("design.play.next")}
              disabled={place >= ids.length - 1}
              onClick={() => step(1)}
            >
              <CaretRightIcon size={16} />
            </button>
          </div>
        )}
        <button type="button" className="design-player-restart" onClick={restart}>
          <ArrowCounterClockwiseIcon size={16} />
          <span className="label-wide">{t("design.play.restart")}</span>
          {page ? null : <span className="kbd">R</span>}
        </button>
      </div>
    </div>
  );
}
