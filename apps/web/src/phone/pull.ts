import { onlineManager, type QueryClient } from "@tanstack/react-query";

export const readyAt = 56;

const furthest = 88;
const stiffness = 130;
const slack = 6;
const shortestMs = 500;
const longestMs = 10_000;

export type PullPath = "still" | "pull" | "other";

export function pullPath({ dx, dy, top }: { dx: number; dy: number; top: number }): PullPath {
  if (top > 0) return "other";
  if (Math.hypot(dx, dy) < slack) return "still";
  return dy > Math.abs(dx) ? "pull" : "other";
}

export function pullHeight(distance: number): number {
  return Math.round(furthest * (1 - Math.exp(-Math.max(0, distance) / stiffness)));
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function refreshShown(client: QueryClient): Promise<boolean> {
  if (!onlineManager.isOnline()) {
    await wait(shortestMs);
    return false;
  }
  const held = client
    .getQueryCache()
    .findAll({ type: "active" })
    .filter(({ state }) => state.status === "success");
  const finished = await Promise.race([
    Promise.all([client.refetchQueries({ type: "active" }), wait(shortestMs)]).then(() => true),
    wait(longestMs).then(() => false),
  ]);
  return finished && held.every(({ state }) => state.status === "success" && state.fetchStatus !== "paused");
}
