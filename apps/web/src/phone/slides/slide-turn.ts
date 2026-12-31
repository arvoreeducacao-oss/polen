export type SlideTurn = "next" | "previous" | null;

const farEnough = 44;

export function slideTurn({ dx, dy, turned }: { dx: number; dy: number; turned: boolean }): SlideTurn {
  const along = turned ? dy : dx;
  const across = turned ? dx : dy;
  if (Math.abs(along) < farEnough || Math.abs(along) < Math.abs(across) * 1.2) return null;
  return along < 0 ? "next" : "previous";
}
