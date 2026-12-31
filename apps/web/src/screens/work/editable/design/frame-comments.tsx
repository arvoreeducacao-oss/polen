import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DriveFrameElement, type DriveComment, type DriveFrameAnchor, type HtmlDeckFramePiece } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { PersonAvatar } from "../../../../components/person-avatar.tsx";
import { Rastro } from "../../../../components/rastro.tsx";

export type FramePinAuthor = { seed: string | null; name: string; picture: string | null; ai?: boolean };

export type FramePin = {
  commentId: string;
  pin: number;
  anchor: DriveFrameAnchor;
  author: FramePinAuthor;
  dimmed?: boolean;
};

export function pinAuthorOf(comment: Pick<DriveComment, "author" | "legacyAuthor" | "madeBy">): FramePinAuthor {
  if (comment.madeBy === "ai") return { seed: null, name: brand.name, picture: null, ai: true };
  if (!comment.author) return { seed: null, name: comment.legacyAuthor ?? "?", picture: null };
  return {
    seed: comment.author.id,
    name: comment.author.name ?? comment.author.email,
    picture: comment.author.picture ?? null,
  };
}

export function PinFace({ author }: { author: FramePinAuthor }) {
  if (author.ai) {
    return (
      <span className="design-comment-pin-face comment-face-brand" aria-hidden="true">
        <Rastro size={14} />
      </span>
    );
  }
  return (
    <PersonAvatar seed={author.seed} name={author.name} picture={author.picture} className="design-comment-pin-face" />
  );
}

export type FrameNote = { commentId: string; anchor: DriveFrameAnchor };

export type FrameComments = {
  pins: readonly FramePin[];
  focused: string | null;
  pending: DriveFrameAnchor | null;
  me?: FramePinAuthor;
  canComment: boolean;
  onComment: (anchor: DriveFrameAnchor, inPlace?: boolean) => void;
  onCancelDraft?: () => void;
  onCloseCard?: () => void;
  onFocus: (commentId: string) => void;
  onFrames: (names: ReadonlyMap<string, string>) => void;
  card?: ReactNode;
  draft?: (frameNumber: number) => ReactNode;
  notes?: readonly FrameNote[];
  note?: (commentId: string) => ReactNode;
};

export const noteGap = 24;
export const noteHeadOffset = 22;

export function notesByFrame(notes: readonly FrameNote[]): Map<string, FrameNote[]> {
  const grouped = new Map<string, FrameNote[]>();
  for (const note of notes) grouped.set(note.anchor.frame, [...(grouped.get(note.anchor.frame) ?? []), note]);
  for (const list of grouped.values()) list.sort((a, b) => a.anchor.point.y - b.anchor.point.y);
  return grouped;
}

export const pinSize = 28;
const cardWidth = 256;
const cardGap = 8;
const cardEdge = 8;
const cardMargin = 36;
const cardShortCanvas = 480;
const cardMinHeight = 160;

type CardViewport = { width: number; height: number };
type CardPoint = { x: number; y: number };

export type CardAnchor = { dx: number | null; dy: number };

function cardMarginIn(viewport: CardViewport): number {
  return viewport.height < cardShortCanvas ? cardEdge : cardMargin;
}

export function cardMaxHeight(viewport: CardViewport): number {
  return Math.max(cardMinHeight, viewport.height - 2 * cardMarginIn(viewport));
}

function besidePin(viewport: CardViewport): boolean {
  return viewport.width >= 2 * (cardWidth + cardGap + cardEdge) + pinSize;
}

export function cardAnchor(pin: CardPoint, viewport: CardViewport, height: number): CardAnchor {
  const tall = Math.min(height, cardMaxHeight(viewport));
  const margin = cardMarginIn(viewport);
  const highest = (top: number, edge: number) => Math.max(edge, Math.min(top, viewport.height - edge - tall));
  if (besidePin(viewport)) return { dx: null, dy: highest(pin.y - pinSize, margin) - pin.y };
  const left = Math.max(cardEdge, Math.min(pin.x, viewport.width - cardWidth - cardEdge));
  const below = pin.y + cardGap;
  const above = pin.y - pinSize - cardGap - tall;
  const top = below + tall + cardEdge > viewport.height && above >= cardEdge ? above : highest(below, cardEdge);
  return { dx: left - pin.x, dy: top - pin.y };
}

export function cardGrown(anchor: CardAnchor, pin: CardPoint, viewport: CardViewport, height: number): CardAnchor {
  const margin = cardMarginIn(viewport);
  const top = pin.y + anchor.dy;
  const over = top + Math.min(height, cardMaxHeight(viewport)) - (viewport.height - margin);
  const rise = Math.min(over, top - margin);
  return rise > 0 ? { ...anchor, dy: anchor.dy - rise } : anchor;
}

export function cardPosition(
  pin: CardPoint,
  viewport: CardViewport,
  anchor: CardAnchor,
): { left: number; top: number } {
  const top = pin.y + anchor.dy;
  if (anchor.dx !== null) return { left: pin.x + anchor.dx, top };
  const right = pin.x + pinSize + cardGap;
  const fits = right + cardWidth + cardEdge <= viewport.width;
  return { left: fits ? right : pin.x - cardGap - cardWidth, top };
}

const cardClass = "design-comment-card";

export function insideCard(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`.${cardClass}`) !== null;
}

export function PinCard({ pin, viewport, children }: { pin: CardPoint; viewport: CardViewport; children: ReactNode }) {
  const { width, height } = viewport;
  const cardRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef(pin);
  const [anchor, setAnchor] = useState(() => cardAnchor(pin, viewport, cardMinHeight));
  useLayoutEffect(() => {
    pinRef.current = pin;
  });
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const canvas = { width, height };
    setAnchor(cardAnchor(pinRef.current, canvas, card.offsetHeight));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      setAnchor((current) => cardGrown(current, pinRef.current, canvas, card.offsetHeight)),
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [width, height]);
  return (
    <div
      ref={cardRef}
      className={cardClass}
      style={{ ...cardPosition(pin, viewport, anchor), maxHeight: cardMaxHeight(viewport) }}
    >
      {children}
    </div>
  );
}

type FrameBox = { x: number; y: number; width: number; height: number };
type Spot = DriveFrameAnchor["point"];

export const FrameCommentsContext = createContext<FrameComments | null>(null);

export function useFrameComments(): FrameComments | null {
  return useContext(FrameCommentsContext);
}

function roundSpot(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function spotOnFrame(frame: FrameBox, world: { x: number; y: number }): Spot | null {
  if (frame.width <= 0 || frame.height <= 0) return null;
  const x = (world.x - frame.x) / frame.width;
  const y = (world.y - frame.y) / frame.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: roundSpot(x), y: roundSpot(y) };
}

export function worldOfSpot(frame: FrameBox, spot: Spot): { x: number; y: number } {
  return { x: frame.x + spot.x * frame.width, y: frame.y + spot.y * frame.height };
}

export type ProbedPiece = {
  frameId: string;
  rect: { x: number; y: number; w: number; h: number };
  piece: HtmlDeckFramePiece | null;
};

const pieceSlack = 1;

export function elementAtSpot(
  frame: { id: string; width: number; height: number },
  spot: Spot,
  probed: ProbedPiece | null,
): DriveFrameElement | undefined {
  if (!probed?.piece || probed.frameId !== frame.id) return undefined;
  const x = spot.x * frame.width;
  const y = spot.y * frame.height;
  const { rect } = probed;
  const inside =
    x >= rect.x - pieceSlack &&
    x <= rect.x + rect.w + pieceSlack &&
    y >= rect.y - pieceSlack &&
    y <= rect.y + rect.h + pieceSlack;
  if (!inside) return undefined;
  const element = DriveFrameElement.safeParse(probed.piece);
  return element.success ? element.data : undefined;
}

export function sameFrameNames(
  current: ReadonlyMap<string, string> | null,
  next: ReadonlyMap<string, string>,
): boolean {
  if (!current || current.size !== next.size) return false;
  for (const [id, name] of next) if (current.get(id) !== name) return false;
  return true;
}
