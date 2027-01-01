import type { MentionCandidate } from "./mention.tsx";

export function searchable(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function matchRank(candidate: MentionCandidate, query: string): number {
  const wanted = searchable(query.trim());
  if (!wanted) return 0;
  const name = searchable(candidate.name);
  if (name.startsWith(wanted)) return 0;
  if (name.split(/\s+/).some((word) => word.startsWith(wanted))) return 1;
  if (candidate.email && searchable(candidate.email).startsWith(wanted)) return 2;
  return 3;
}

export function rankCandidates(candidates: MentionCandidate[], query: string): MentionCandidate[] {
  return candidates
    .map((candidate, position) => ({ candidate, position, rank: matchRank(candidate, query) }))
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(b.candidate.reachable === true) - Number(a.candidate.reachable === true) ||
        a.position - b.position,
    )
    .map((entry) => entry.candidate);
}
