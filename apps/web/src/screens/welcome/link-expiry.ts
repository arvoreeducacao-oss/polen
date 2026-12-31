const clockSlackMs = 15_000;

export function linkHasEnded(expiresAt: string, now: number): boolean {
  const ends = Date.parse(expiresAt);
  return Number.isNaN(ends) || ends - now <= clockSlackMs;
}
