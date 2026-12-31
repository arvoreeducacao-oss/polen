import { alignGroupScales } from "./blueprint.ts";

const fitStep = 0.05;

function overflows(block: HTMLElement): boolean {
  const content = block.firstElementChild instanceof HTMLElement ? block.firstElementChild : block;
  return content.scrollHeight > block.clientHeight + 1 || content.scrollWidth > block.clientWidth + 1;
}

function markOverflow(block: HTMLElement): boolean {
  const overflow = overflows(block);
  if (overflow) block.dataset.overflow = "true";
  else delete block.dataset.overflow;
  return overflow;
}

function shrink(block: HTMLElement): number {
  const min = Number(block.dataset.fitMin ?? "0.6");
  let fit = 1;
  block.style.setProperty("--fit", "1");
  while (overflows(block) && fit > min) {
    fit = Math.max(min, Number((fit - fitStep).toFixed(2)));
    block.style.setProperty("--fit", String(fit));
  }
  return fit;
}

export function fitBlock(block: HTMLElement): boolean {
  shrink(block);
  return markOverflow(block);
}

export function fitSlide(root: HTMLElement): boolean {
  const blocks = [...root.querySelectorAll<HTMLElement>("[data-fit]")];
  const entries = blocks.map((block, index) => ({
    key: String(index),
    group: block.dataset.fitGroup ?? null,
    scale: shrink(block),
  }));
  const scales = alignGroupScales(entries);
  let overflow = false;
  blocks.forEach((block, index) => {
    block.style.setProperty("--fit", String(scales.get(String(index)) ?? 1));
    if (markOverflow(block)) overflow = true;
  });
  return overflow;
}

export function fitAround(block: HTMLElement): void {
  const slide = block.dataset.fitGroup ? block.closest<HTMLElement>(".deck-slide") : null;
  if (slide) fitSlide(slide);
  else fitBlock(block);
}
