export type Stop = "half" | "full";

const flick = 0.5;
const letGo = 0.7;
const halfShare = 0.56;

export function halfOf(whole: number, atLeast = 0): number {
  return Math.min(whole, Math.max(whole * halfShare, atLeast));
}

export function nextStop(input: { height: number; half: number; full: number; speed: number }): Stop | "closed" {
  const { height, half, full, speed } = input;
  const raised = height > half;
  if (speed > flick) return raised ? "half" : "closed";
  if (speed < -flick) return raised ? "full" : "half";
  if (height < half * letGo) return "closed";
  return height > (half + full) / 2 ? "full" : "half";
}

export type Touch = { place: number; at: number };

const recentMs = 100;

export function speedOf(touches: readonly Touch[]): number {
  const last = touches.at(-1);
  const first = last ? touches.find((touch) => last.at - touch.at <= recentMs) : undefined;
  if (!last || !first || last.at === first.at) return 0;
  return (last.place - first.place) / (last.at - first.at);
}
