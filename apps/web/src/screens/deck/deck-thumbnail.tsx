import { htmlDeckSlideSteps, type HtmlDeck, type HtmlDeckFrameEvent, type HtmlDeckSlide } from "@polen/shared";
import { useMemo } from "react";
import { DeckFrame, type DeckFrameAssets, type DeckFrameView } from "./deck-frame.tsx";

export function DeckSlideThumbnail({
  css,
  slide,
  assets,
  title,
  className,
  onEvent,
}: {
  css: string;
  slide: HtmlDeckSlide;
  assets: DeckFrameAssets;
  title: string;
  className?: string;
  onEvent?: (event: HtmlDeckFrameEvent) => void;
}) {
  const deck = useMemo<HtmlDeck>(
    () => ({ schemaVersion: 1, css, slides: [{ id: slide.id, html: slide.html, notes: "", transition: "none" }] }),
    [css, slide.id, slide.html],
  );
  const steps = htmlDeckSlideSteps(slide.html);
  const view = useMemo<DeckFrameView>(
    () => ({ index: 0, step: steps, play: false, mode: "slide", editable: false, badges: false, transition: null }),
    [steps],
  );
  return (
    <DeckFrame
      deck={deck}
      view={view}
      assets={assets}
      title={title}
      className={className}
      onEvent={onEvent}
      thumbnail
    />
  );
}
