import { extraImagesNote, maxToolResultImages, type ToolImage } from "@polen/shared";
import type { ProviderRound, ProviderToolResult } from "../providers/types.ts";

export const maxRequestImages = 20;
export const maxRequestImageChars = 24 * 1024 * 1024;

type WithImages = { output: string; images?: ToolImage[] };

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many.replace("#", String(count));
}

export function droppedImagesNote(count: number): string {
  return `[${plural(count, "The image", "# images")} from this result ${plural(count, "is", "are")} no longer shown. Call the tool again to see ${plural(count, "it", "them")}.]`;
}

export function hiddenImagesNote(count: number): string {
  return `[The tool returned ${plural(count, "an image", "# images")}, but this model cannot see images.]`;
}

function withNote<T extends WithImages>(result: T, kept: ToolImage[], note: string): T {
  return { ...result, output: `${result.output}\n\n${note}`, images: kept.length > 0 ? kept : undefined };
}

export function limitedImages<T extends WithImages>(result: T, modelSeesImages: boolean): T {
  const images = result.images ?? [];
  if (images.length === 0) return result;
  if (!modelSeesImages) return withNote(result, [], hiddenImagesNote(images.length));
  if (images.length <= maxToolResultImages) return result;
  return withNote(result, images.slice(0, maxToolResultImages), extraImagesNote(images.length - maxToolResultImages));
}

function keptOnly(result: ProviderToolResult, keep: (image: ToolImage) => boolean): ProviderToolResult {
  const images = result.images ?? [];
  const kept = images.filter(keep);
  if (kept.length === images.length) return result;
  return withNote(result, kept, droppedImagesNote(images.length - kept.length));
}

export function roundsWithoutImages(rounds: ProviderRound[]): ProviderRound[] {
  return rounds.map((round) => ({
    ...round,
    toolResults: round.toolResults.map((result) => keptOnly(result, () => false)),
  }));
}

export function roundsWithRecentImages(rounds: ProviderRound[]): ProviderRound[] {
  const kept = new Set<ToolImage>();
  let chars = 0;
  for (const round of [...rounds].reverse()) {
    for (const result of [...round.toolResults].reverse()) {
      for (const image of [...(result.images ?? [])].reverse()) {
        if (kept.size >= maxRequestImages || chars + image.base64.length > maxRequestImageChars) continue;
        kept.add(image);
        chars += image.base64.length;
      }
    }
  }
  return rounds.map((round) => ({
    ...round,
    toolResults: round.toolResults.map((result) => keptOnly(result, (image) => kept.has(image))),
  }));
}
