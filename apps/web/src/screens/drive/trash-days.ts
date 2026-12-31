const dayMs = 24 * 60 * 60 * 1000;

export function trashDaysLeft(trashedAt: string, trashDays: number, now: number = Date.now()): number {
  const deadline = Date.parse(trashedAt) + trashDays * dayMs;
  return Math.max(0, Math.ceil((deadline - now) / dayMs));
}
