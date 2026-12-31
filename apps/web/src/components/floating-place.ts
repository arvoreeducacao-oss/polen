export type FloatingSide = "top" | "bottom";
export type FloatingAlign = "start" | "end";
export type FloatingRect = { left: number; top: number; right: number; bottom: number };
export type FloatingPlacement = {
  left: number;
  top: number;
  side: FloatingSide;
  align: FloatingAlign;
  maxHeight: number;
};

export const viewportMargin = 8;

export function placeFloating(
  anchor: FloatingRect,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  preferred: { side: FloatingSide; align: FloatingAlign },
  offset = 4,
): FloatingPlacement {
  const below = viewport.height - anchor.bottom - offset - viewportMargin;
  const above = anchor.top - offset - viewportMargin;
  const fitsPreferred = preferred.side === "bottom" ? size.height <= below : size.height <= above;
  const side: FloatingSide = fitsPreferred
    ? preferred.side
    : preferred.side === "bottom"
      ? above > below
        ? "top"
        : "bottom"
      : below > above
        ? "bottom"
        : "top";
  const room = Math.max(side === "bottom" ? below : above, 0);
  const height = Math.min(size.height, room);
  const top = side === "bottom" ? anchor.bottom + offset : anchor.top - offset - height;

  const startLeft = anchor.left;
  const endLeft = anchor.right - size.width;
  const fitsStart = startLeft + size.width <= viewport.width - viewportMargin;
  const fitsEnd = endLeft >= viewportMargin;
  const align: FloatingAlign =
    preferred.align === "end" ? (fitsEnd || !fitsStart ? "end" : "start") : fitsStart || !fitsEnd ? "start" : "end";
  const rawLeft = align === "start" ? startLeft : endLeft;
  const left = Math.min(
    Math.max(rawLeft, viewportMargin),
    Math.max(viewport.width - size.width - viewportMargin, viewportMargin),
  );

  return { left, top, side, align, maxHeight: room };
}

const owners = new WeakMap<Element, Element>();

export function setFloatingOwner(floating: Element, owner: Element | null): void {
  if (owner) owners.set(floating, owner);
  else owners.delete(floating);
}

export function insideRoot(root: Element | null, target: EventTarget | null): boolean {
  let node: Node | null = target instanceof Node ? target : null;
  for (let hops = 0; node && hops < 8; hops += 1) {
    if (root?.contains(node)) return true;
    const element = node instanceof Element ? node : node.parentElement;
    const floating = element?.closest("[data-floating]");
    if (!floating) return false;
    node = owners.get(floating) ?? null;
  }
  return false;
}
