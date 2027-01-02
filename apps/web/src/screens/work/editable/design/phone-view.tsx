import { designFrameNumber, type Design, type DesignFrame } from "@polen/shared";
import { PlayIcon } from "@phosphor-icons/react";
import { ChatCircleIcon } from "../../../../components/icons.tsx";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { DeckFrame, type DeckFrameAssets, type DeckFrameView } from "../../../deck/deck-frame.tsx";
import { PinFace, spotOnFrame, type FrameComments } from "./frame-comments.tsx";
import { frameDeck, frameIsEmpty } from "./frames.ts";
import { playStart } from "./play.ts";
import { currentPhoneFrame, framesAround, phoneChips, phoneFrameHeight, phoneFrameOrder } from "./phone-list.ts";
import { useElementSize } from "./use-element-size.ts";

const phoneFrameView: DeckFrameView = {
  index: 0,
  step: 0,
  play: false,
  mode: "slide",
  editable: false,
  badges: false,
  transition: null,
};

const listPadding = 16;
const chipStripInset = 12;
const nearMargin = "100% 0px";

function PhoneFramePage({ frame, css, assets }: { frame: DesignFrame; css: string; assets: DeckFrameAssets }) {
  const html = frame.html;
  const deck = useMemo(() => frameDeck(css, { html }), [css, html]);
  const size = useMemo(() => ({ width: frame.width, height: frame.height }), [frame.width, frame.height]);
  return (
    <DeckFrame
      deck={deck}
      view={phoneFrameView}
      assets={assets}
      title={frame.name}
      size={size}
      className="design-phone-page"
    />
  );
}

export function DesignPhoneView({
  design,
  assets,
  comments,
  writing,
  onPlay,
}: {
  design: Design;
  assets: DeckFrameAssets;
  comments: FrameComments | null;
  writing: boolean;
  onPlay: (frameId: string) => void;
}) {
  const { t, number } = useI18n();
  const list = useElementSize();
  const frames = useMemo(() => phoneFrameOrder(design), [design]);
  const chips = useMemo(() => phoneChips(design), [design]);
  const [observed, setNear] = useState<ReadonlySet<string>>(() => new Set());
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [commenting, setCommenting] = useState(false);
  const boxWidth = Math.max(0, list.width - listPadding * 2);
  const canComment = Boolean(comments?.canComment);
  const current = frames.find((frame) => frame.id === currentId) ?? frames[0] ?? null;
  const observes = typeof IntersectionObserver !== "undefined";
  const near = useMemo(
    () => (observes ? observed : framesAround(frames, current?.id ?? null)),
    [observes, observed, frames, current?.id],
  );

  useEffect(() => {
    const root = list.node;
    if (!root || !observes) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setNear((previous) => {
          const next = new Set(previous);
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.frameId;
            if (!id) continue;
            if (entry.isIntersecting) next.add(id);
            else next.delete(id);
          }
          return next.size === previous.size && [...next].every((id) => previous.has(id)) ? previous : next;
        });
      },
      { root, rootMargin: nearMargin },
    );
    for (const item of root.querySelectorAll<HTMLElement>("[data-frame-id]")) observer.observe(item);
    return () => observer.disconnect();
  }, [list.node, frames, observes]);

  const frameTops = useCallback(() => {
    const root = list.node;
    if (!root) return [];
    return [...root.querySelectorAll<HTMLElement>("[data-frame-id]")].map((item) => ({
      id: item.dataset.frameId ?? "",
      top: item.offsetTop - listPadding,
    }));
  }, [list.node]);

  const onScroll = () => {
    const root = list.node;
    if (root) setCurrentId(currentPhoneFrame(frameTops(), root.scrollTop));
  };

  const scrollToFrame = useCallback(
    (id: string) => {
      const root = list.node;
      const top = frameTops().find((item) => item.id === id)?.top;
      if (root && top !== undefined) root.scrollTo({ top: Math.max(0, top) });
      setCurrentId(id);
    },
    [list.node, frameTops],
  );

  const chipsRef = useRef<HTMLDivElement>(null);
  const currentSection = current?.section ?? null;
  useEffect(() => {
    if (!currentSection) return;
    const strip = chipsRef.current;
    const chip = strip?.querySelector<HTMLElement>(`[data-section-id="${currentSection}"]`);
    if (!strip || !chip) return;
    const left = chip.offsetLeft;
    const right = left + chip.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollTo({ left: left - chipStripInset });
    else if (right > strip.scrollLeft + strip.clientWidth)
      strip.scrollTo({ left: right - strip.clientWidth + chipStripInset });
  }, [currentSection]);

  const focusedPin = comments?.pins.find((pin) => pin.commentId === comments.focused) ?? null;
  const scrolledPin = useRef<string | null>(null);
  useEffect(() => {
    if (!focusedPin) {
      scrolledPin.current = null;
      return;
    }
    if (scrolledPin.current === focusedPin.commentId) return;
    scrolledPin.current = focusedPin.commentId;
    scrollToFrame(focusedPin.anchor.frame);
  }, [focusedPin, scrollToFrame]);

  const commentOn = (frame: DesignFrame) => (event: MouseEvent<HTMLDivElement>) => {
    if (!commenting || !comments) return;
    const box = event.currentTarget.getBoundingClientRect();
    const spot = spotOnFrame(
      { x: box.left, y: box.top, width: box.width, height: box.height },
      { x: event.clientX, y: event.clientY },
    );
    if (!spot) return;
    comments.onComment({ frame: frame.id, point: spot });
    setCommenting(false);
  };

  return (
    <div className={`design-phone${commenting ? " commenting" : ""}`}>
      {chips.length > 0 ? (
        <div ref={chipsRef} className="design-phone-chips" role="toolbar" aria-label={t("design.phone.sections")}>
          {chips.map((chip) => {
            const on = current?.section === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                data-section-id={chip.id}
                className={`chip${on ? " on" : ""}`}
                aria-pressed={on}
                aria-label={t("design.sectionLabel", { name: chip.name, count: chip.count })}
                onClick={() => scrollToFrame(chip.firstFrame)}
              >
                {chip.name}
                <span className="design-phone-chip-count">{number(chip.count)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div ref={list.ref} className="design-phone-list" onScroll={onScroll}>
        {frames.map((frame) => (
          <article key={frame.id} className="design-phone-frame" data-frame-id={frame.id}>
            <div className="design-phone-label">
              <span className="design-phone-number">{designFrameNumber(design, frame)}</span>
              <b>{frame.name}</b>
              {frame.route ? <span className="design-phone-route">{frame.route}</span> : null}
            </div>
            <div
              className="design-phone-box"
              style={{ height: phoneFrameHeight(frame, boxWidth) }}
              onClick={commentOn(frame)}
            >
              {near.has(frame.id) && boxWidth > 0 ? (
                <PhoneFramePage frame={frame} css={design.css} assets={assets} />
              ) : (
                <div className="design-frame-placeholder" aria-hidden="true" />
              )}
              <div className="design-phone-shield" aria-hidden="true" />
              {frameIsEmpty(frame) ? <span className="design-phone-empty">{t("design.emptyFrame")}</span> : null}
              {comments?.pins
                .filter((pin) => pin.anchor.frame === frame.id)
                .map((pin) => {
                  const on = pin.commentId === comments.focused;
                  return (
                    <button
                      key={pin.commentId}
                      type="button"
                      className={`design-comment-pin${on ? " on" : ""}`}
                      style={{ left: `${pin.anchor.point.x * 100}%`, top: `${pin.anchor.point.y * 100}%` }}
                      aria-label={t("drive.comments.pinBy", { number: number(pin.pin), name: pin.author.name })}
                      aria-pressed={on}
                      onClick={(event) => {
                        event.stopPropagation();
                        comments.onFocus(pin.commentId);
                      }}
                    >
                      <PinFace author={pin.author} />
                    </button>
                  );
                })}
              {comments?.pending?.frame === frame.id ? (
                <span
                  className="design-comment-pin pending"
                  aria-hidden="true"
                  style={{ left: `${comments.pending.point.x * 100}%`, top: `${comments.pending.point.y * 100}%` }}
                >
                  {comments.me ? <PinFace author={comments.me} /> : <ChatCircleIcon size={12} weight="bold" />}
                </span>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      {commenting ? (
        <p className="design-phone-hint" role="status">
          {t("design.phone.commentHint")}
        </p>
      ) : null}
      {writing && !canComment ? null : (
        <div className="design-phone-bar">
          {writing ? null : (
            <button type="button" className="btn" onClick={() => onPlay(playStart(design, current?.id ?? null))}>
              <PlayIcon size={16} weight="fill" />
              {t("design.play")}
            </button>
          )}
          {canComment ? (
            <button
              type="button"
              className={`btn${commenting ? "" : " p"}`}
              aria-pressed={commenting}
              onClick={() => setCommenting((value) => !value)}
            >
              <ChatCircleIcon size={16} weight="bold" />
              {commenting ? t("design.phone.cancelComment") : t("design.phone.comment")}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
