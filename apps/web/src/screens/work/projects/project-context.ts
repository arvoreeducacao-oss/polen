export function contextPercent(tokens: number, windowTokens: number): number {
  if (tokens <= 0 || windowTokens <= 0) return 0;
  return Math.max(1, Math.round((tokens / windowTokens) * 100));
}
