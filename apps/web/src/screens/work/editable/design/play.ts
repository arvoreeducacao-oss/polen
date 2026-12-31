import { designDeviceSizes, designFrameLinks, type Design, type DesignDevice, type DesignFrame } from "@polen/shared";
import type { CanvasSize } from "./canvas-math.ts";

export type PlayState = { trail: string[] };

const playScreenSlack = 1.2;

const maxPlayUnder = 20;

const controlPattern = /<details[\s>]|<input\b[^>]*\btype\s*=\s*["']?(?:checkbox|radio)\b/i;

export function frameHasLinks(frame: Pick<DesignFrame, "html">): boolean {
  return designFrameLinks(frame.html).length > 0;
}

export function frameIsPlayable(frame: Pick<DesignFrame, "html">): boolean {
  return frameHasLinks(frame) || controlPattern.test(frame.html);
}

export function playStart(design: Pick<Design, "frames" | "start">, selectedId: string | null): string {
  const ids = new Set(design.frames.map((frame) => frame.id));
  if (selectedId && ids.has(selectedId)) return selectedId;
  if (design.start && ids.has(design.start)) return design.start;
  return design.frames[0]?.id ?? "";
}

export function playCurrent(design: Pick<Design, "frames">, state: PlayState): DesignFrame | null {
  for (let index = state.trail.length - 1; index >= 0; index -= 1) {
    const frame = design.frames.find((item) => item.id === state.trail[index]);
    if (frame) return frame;
  }
  return design.frames[0] ?? null;
}

export function playFollow(design: Pick<Design, "frames">, state: PlayState, link: string | null): PlayState {
  if (!link || !design.frames.some((frame) => frame.id === link)) return state;
  if (state.trail.at(-1) === link) return state;
  if (state.trail.at(-2) === link) return playBack(state);
  return { trail: [...state.trail, link].slice(-200) };
}

export function playBack(state: PlayState): PlayState {
  return state.trail.length > 1 ? { trail: state.trail.slice(0, -1) } : state;
}

export function playStep(state: PlayState, order: readonly string[], step: 1 | -1): PlayState {
  if (step === -1 && state.trail.length > 1) return playBack(state);
  const place = order.indexOf(state.trail.at(-1) ?? "");
  const target = place === -1 ? undefined : order[place + step];
  if (!target) return state;
  return step === 1 ? { trail: [...state.trail, target].slice(-200) } : { trail: [target] };
}

type FrameSize = Pick<DesignFrame, "width" | "height">;

function playScreenDevice(frame: FrameSize): "phone" | "tablet" | "desktop" {
  if (frame.width <= designDeviceSizes.phone.width * playScreenSlack) return "phone";
  return frame.width <= designDeviceSizes.tablet.width * playScreenSlack ? "tablet" : "desktop";
}

export function playScreen(frame: FrameSize): CanvasSize {
  const screen = designDeviceSizes[playScreenDevice(frame)];
  return { width: frame.width, height: Math.min(frame.height, screen.height) };
}

export function playDevice(frame: FrameSize & Pick<DesignFrame, "device">): DesignDevice {
  const device = playScreenDevice(frame);
  return frame.device === "custom" && frame.height >= designDeviceSizes[device].height ? device : frame.device;
}

export function playUnder(design: Pick<Design, "frames">, state: PlayState): number[] {
  const under: number[] = [];
  let above = design.frames.find((frame) => frame.id === state.trail.at(-1));
  if (!above) return under;
  const screen = playScreen(above);
  for (let place = state.trail.length - 2; place >= 0 && under.length < maxPlayUnder; place -= 1) {
    const index = design.frames.findIndex((frame) => frame.id === state.trail[place]);
    const frame = design.frames[index];
    if (!frame || !designFrameLinks(frame.html).includes(above.id)) break;
    const size = playScreen(frame);
    if (size.width !== screen.width || size.height !== screen.height) break;
    under.push(index);
    above = frame;
  }
  return under;
}

export function playFit(frame: Pick<DesignFrame, "width" | "height">, area: CanvasSize, padding = 32): CanvasSize {
  const scale = Math.max(
    0.05,
    Math.min(1, (area.width - padding * 2) / frame.width, (area.height - padding * 2) / frame.height),
  );
  return { width: Math.round(frame.width * scale), height: Math.round(frame.height * scale) };
}
