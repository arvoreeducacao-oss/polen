import { prefersReducedMotion } from "./motion.tsx";
import "./pollen-burst.css";

export type PollenTone = "honey" | "grain" | "edge";

export type PollenGrain = {
  size: number;
  tone: PollenTone;
  x: number;
  y: number;
  delay: number;
};

export const pollenGrains: readonly PollenGrain[] = [
  { size: 6, tone: "honey", x: -34, y: -22, delay: 0 },
  { size: 5, tone: "grain", x: -14, y: -27, delay: 0.03 },
  { size: 6, tone: "honey", x: 6, y: -28, delay: 0.01 },
  { size: 4, tone: "edge", x: 24, y: -24, delay: 0.05 },
  { size: 5, tone: "grain", x: 40, y: -12, delay: 0.02 },
  { size: 4, tone: "honey", x: -44, y: -2, delay: 0.04 },
  { size: 4, tone: "edge", x: 42, y: 12, delay: 0.06 },
  { size: 4, tone: "honey", x: -36, y: 22, delay: 0.03 },
  { size: 3, tone: "grain", x: -8, y: 30, delay: 0.07 },
  { size: 4, tone: "honey", x: 18, y: 28, delay: 0.04 },
];

const cleanupMs = 900;

export function releasePollen(origin: HTMLElement): void {
  if (prefersReducedMotion()) return;
  const rect = origin.getBoundingClientRect();
  const burst = document.createElement("span");
  burst.className = "pollen-burst";
  burst.style.left = `${rect.left + rect.width / 2}px`;
  burst.style.top = `${rect.top + rect.height / 2}px`;
  for (const grain of pollenGrains) {
    const element = document.createElement("i");
    element.className = `pollen-grain ${grain.tone}`;
    element.style.setProperty("--size", `${grain.size}px`);
    element.style.setProperty("--x", `${grain.x}px`);
    element.style.setProperty("--y", `${grain.y}px`);
    element.style.setProperty("--delay", `${grain.delay}s`);
    element.addEventListener(
      "animationend",
      () => {
        element.remove();
        if (burst.childElementCount === 0) burst.remove();
      },
      { once: true },
    );
    burst.append(element);
  }
  document.body.append(burst);
  window.setTimeout(() => burst.remove(), cleanupMs);
}
