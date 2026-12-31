import { roundDeckFrame } from "@polen/shared";
import { framesBounds, slideHeight, slideWidth, type Frame, type SlideBlueprint } from "../blueprint.ts";

export type SlideOwner = { id: string; frame: Frame; hasText: boolean; editableInside: boolean };

export type Guide = { axis: "x" | "y"; at: number; from: number; to: number };

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const handles: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export const minimumSize = 16;

export function slideOwners(blueprint: SlideBlueprint): SlideOwner[] {
  const order: string[] = [];
  const frames = new Map<string, Frame[]>();
  const text = new Set<string>();
  const inside = new Set<string>();
  for (const block of blueprint.blocks) {
    if (!block.owner) continue;
    if (!frames.has(block.owner)) {
      order.push(block.owner);
      frames.set(block.owner, []);
    }
    frames.get(block.owner)?.push(block.frame);
    if (block.kind === "text" && block.spans.some((span) => span.path !== null)) text.add(block.owner);
    if (block.kind === "table" && block.table) inside.add(block.owner);
    if (
      (block.kind === "image" && !block.image) ||
      (block.kind === "table" && !block.table) ||
      (block.kind === "chart" && !block.chart)
    ) {
      inside.add(block.owner);
    }
  }
  const layer = new Map<string, number>();
  blueprint.blocks.forEach((block, index) => {
    if (block.owner) layer.set(block.owner, index);
  });
  return order
    .map((id) => ({
      id,
      frame: framesBounds(frames.get(id) ?? []),
      hasText: text.has(id),
      editableInside: text.has(id) || inside.has(id),
    }))
    .sort((a, b) => (layer.get(a.id) ?? 0) - (layer.get(b.id) ?? 0));
}

export function moveFrame(frame: Frame, dx: number, dy: number): Frame {
  return { ...frame, x: frame.x + dx, y: frame.y + dy };
}

function xLines(frame: Frame): number[] {
  return [frame.x, frame.x + frame.w / 2, frame.x + frame.w];
}

function yLines(frame: Frame): number[] {
  return [frame.y, frame.y + frame.h / 2, frame.y + frame.h];
}

function closest(moving: number[], targets: number[], threshold: number): { delta: number; at: number } | null {
  let best: { delta: number; at: number } | null = null;
  for (const line of moving) {
    for (const target of targets) {
      const delta = target - line;
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta)))
        best = { delta, at: target };
    }
  }
  return best;
}

export function snapMove(
  moving: Frame,
  others: Frame[],
  threshold: number,
): { dx: number; dy: number; guides: Guide[] } {
  const slide: Frame = { x: 0, y: 0, w: slideWidth, h: slideHeight };
  const targetsX = [...xLines(slide), ...others.flatMap(xLines)];
  const targetsY = [...yLines(slide), ...others.flatMap(yLines)];
  const snapX = closest(xLines(moving), targetsX, threshold);
  const snapY = closest(yLines(moving), targetsY, threshold);
  const dx = snapX?.delta ?? 0;
  const dy = snapY?.delta ?? 0;
  const placed = moveFrame(moving, dx, dy);
  const guides: Guide[] = [];
  if (snapX) {
    const related = [slide, ...others].filter((frame) => xLines(frame).some((line) => Math.abs(line - snapX.at) < 0.5));
    const span = framesBounds([placed, ...related]);
    guides.push({ axis: "x", at: snapX.at, from: span.y, to: span.y + span.h });
  }
  if (snapY) {
    const related = [slide, ...others].filter((frame) => yLines(frame).some((line) => Math.abs(line - snapY.at) < 0.5));
    const span = framesBounds([placed, ...related]);
    guides.push({ axis: "y", at: snapY.at, from: span.x, to: span.x + span.w });
  }
  return { dx, dy, guides };
}

export function resizeFrame(start: Frame, handle: Handle, dx: number, dy: number, keepRatio: boolean): Frame {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle.includes("w")) left = Math.min(left + dx, right - minimumSize);
  if (handle.includes("e")) right = Math.max(right + dx, left + minimumSize);
  if (handle.includes("n")) top = Math.min(top + dy, bottom - minimumSize);
  if (handle.includes("s")) bottom = Math.max(bottom + dy, top + minimumSize);
  let frame: Frame = { x: left, y: top, w: right - left, h: bottom - top };
  if (keepRatio && start.w > 0 && start.h > 0) {
    const ratio = start.w / start.h;
    const corner = handle.length === 2;
    const byWidth = corner
      ? Math.abs(frame.w - start.w) >= Math.abs(frame.h - start.h) * ratio
      : handle === "e" || handle === "w";
    const w = byWidth ? frame.w : frame.h * ratio;
    const h = byWidth ? frame.w / ratio : frame.h;
    frame = {
      x: handle.includes("w")
        ? start.x + start.w - w
        : handle === "n" || handle === "s"
          ? start.x + (start.w - w) / 2
          : start.x,
      y: handle.includes("n")
        ? start.y + start.h - h
        : handle === "e" || handle === "w"
          ? start.y + (start.h - h) / 2
          : start.y,
      w,
      h,
    };
  }
  return roundFrame(frame);
}

export const roundFrame: (frame: Frame) => Frame = roundDeckFrame;

export function intersects(a: Frame, b: Frame): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function frameFromPoints(a: { x: number; y: number }, b: { x: number; y: number }): Frame {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}
