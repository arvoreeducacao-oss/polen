import { useMemo } from "react";
import { HtmlDeck, parseDeck, type Deck, type DriveBlobRef, type DriveSlideAnchor } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { slideBlueprint, type Frame } from "../slides/blueprint.ts";
import { slideOwners } from "../slides/editor/geometry.ts";
import { useDeckAssets } from "../deck/deck-frame.tsx";
import { DeckSlideThumbnail } from "../deck/deck-thumbnail.tsx";
import { SlideCanvas } from "../slides/slide-canvas.tsx";
import { useDriveFileText, useDriveVersion } from "./api.ts";

const noContent: DriveBlobRef = { sha256: "0".repeat(64), size: 0, mediaType: "application/json", name: "none" };

function deckOf(text: string | undefined): Deck | null {
  if (text === undefined) return null;
  try {
    return parseDeck(text);
  } catch {
    return null;
  }
}

function htmlDeckOf(text: string | undefined): HtmlDeck | null {
  if (text === undefined) return null;
  try {
    const parsed = HtmlDeck.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function HtmlSlideBefore({ deck, index, title }: { deck: HtmlDeck; index: number; title: string }) {
  const assets = useDeckAssets(deck);
  const slide = deck.slides[index];
  if (!slide) return null;
  return (
    <div className="drive-card-slide">
      <DeckSlideThumbnail css={deck.css} slide={slide} assets={assets} title={title} className="html-deck-frame" />
    </div>
  );
}

function pieceFrame(deck: Deck, index: number, piece: string | undefined): Frame | null {
  const slide = deck.slides[index];
  if (!slide || piece === undefined) return null;
  const blueprint = slideBlueprint(slide, { index, total: deck.slides.length, footer: deck.footer, editing: false });
  return slideOwners(blueprint).find((owner) => owner.id === piece)?.frame ?? null;
}

export function SlideBefore({
  itemId,
  version,
  anchor,
}: {
  itemId: string;
  version: number;
  anchor: DriveSlideAnchor;
}) {
  const { t } = useI18n();
  const found = useDriveVersion(itemId, version);
  const manifest = found.data?.manifest;
  const artifact =
    manifest?.kind === "artifact" && (manifest.artifactKind === "presentation" || manifest.artifactKind === "deck")
      ? manifest
      : null;
  const source = useDriveFileText(itemId, artifact?.content ?? noContent, artifact !== null);
  const html = artifact?.artifactKind === "deck";
  const deck = useMemo(() => (html ? null : deckOf(source.data)), [html, source.data]);
  const htmlDeck = useMemo(() => (html ? htmlDeckOf(source.data) : null), [html, source.data]);
  const title = anchor.title || t("drive.comments.slideUntitled");
  const htmlIndex = htmlDeck ? htmlDeck.slides.findIndex((slide) => slide.id === anchor.slide) : -1;
  if (htmlDeck && htmlIndex >= 0) return <HtmlSlideBefore deck={htmlDeck} index={htmlIndex} title={title} />;
  const index = deck ? deck.slides.findIndex((slide) => slide.id === anchor.slide) : -1;
  if (!deck || index < 0) return <blockquote>{title}</blockquote>;
  const frame = pieceFrame(deck, index, anchor.piece?.id);
  return (
    <div className="drive-card-slide">
      <SlideCanvas deck={deck} index={index} label={title}>
        {frame ? (
          <span
            className="deck-comment-piece"
            aria-hidden="true"
            style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
          />
        ) : null}
      </SlideCanvas>
    </div>
  );
}
