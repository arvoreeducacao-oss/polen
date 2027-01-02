import { useQuery } from "@tanstack/react-query";
import type { DriveItemKind, DriveMe } from "@polen/shared";
import { api } from "../../lib/api.ts";
import { useDriveLinks, useDriveSearch, useDriveStatus } from "../drive/api.ts";
import { mergeResults, queryWords, type MergedResult } from "./merge.ts";

export type KindFilter = "all" | Exclude<DriveItemKind, "folder">;

export type SearchState = {
  me: DriveMe | null;
  words: string[];
  results: MergedResult[];
  waiting: boolean;
  stale: boolean;
  failed: boolean;
  driveFailed: boolean;
  error: unknown;
  retry: () => Promise<{ isError: boolean }>;
};

export function continuesQuery(previous: string, next: string): boolean {
  return next.length > 0 && (next.startsWith(previous) || previous.startsWith(next));
}

export function useSearch(query: string, kind: KindFilter, { keepPrevious = false } = {}): SearchState {
  const status = useDriveStatus();
  const me = status.data?.state === "ready" ? status.data.person : null;
  const searchesLocal = kind === "all" || kind === "conversation";
  const local = useQuery({
    queryKey: ["search", query],
    queryFn: () => api.search(query),
    enabled: query.length > 0 && searchesLocal,
    placeholderData: (previous, previousQuery) =>
      keepPrevious && previousQuery && continuesQuery(previousQuery.queryKey[1] ?? "", query) ? previous : undefined,
  });
  const drive = useDriveSearch(query, kind === "all" ? null : kind, me !== null, null, (previousQuery) =>
    keepPrevious ? continuesQuery(previousQuery, query) : false,
  );
  const links = useDriveLinks(me !== null);
  const localResults = searchesLocal ? (local.data?.results ?? []) : [];
  const driveResults = (drive.data?.results ?? []).filter(({ item }) => kind === "all" || item.kind === kind);
  return {
    me,
    words: queryWords(query),
    results: mergeResults(localResults, me ? driveResults : [], links.data ?? []),
    waiting: (searchesLocal && local.isLoading) || (me !== null && drive.isLoading),
    stale: (searchesLocal && local.isPlaceholderData) || (me !== null && drive.isPlaceholderData),
    failed: (!searchesLocal || local.isError) && (me === null || drive.isError),
    driveFailed: me !== null && drive.isError,
    error: local.error ?? drive.error,
    retry: async () => {
      const [localAgain, driveAgain] = await Promise.all([local.refetch(), drive.refetch()]);
      return { isError: localAgain.isError && driveAgain.isError };
    },
  };
}
