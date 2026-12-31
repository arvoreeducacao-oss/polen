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
  failed: boolean;
  driveFailed: boolean;
  error: unknown;
  retry: () => Promise<{ isError: boolean }>;
};

export function useSearch(query: string, kind: KindFilter): SearchState {
  const status = useDriveStatus();
  const me = status.data?.state === "ready" ? status.data.person : null;
  const searchesLocal = kind === "all" || kind === "conversation";
  const local = useQuery({
    queryKey: ["search", query],
    queryFn: () => api.search(query),
    enabled: query.length > 0 && searchesLocal,
  });
  const drive = useDriveSearch(query, kind === "all" ? null : kind, me !== null);
  const links = useDriveLinks(me !== null);
  const localResults = searchesLocal ? (local.data?.results ?? []) : [];
  return {
    me,
    words: queryWords(query),
    results: mergeResults(localResults, me ? (drive.data?.results ?? []) : [], links.data ?? []),
    waiting: (searchesLocal && local.isLoading) || (me !== null && drive.isLoading),
    failed: (!searchesLocal || local.isError) && (me === null || drive.isError),
    driveFailed: me !== null && drive.isError,
    error: local.error ?? drive.error,
    retry: async () => {
      const [localAgain, driveAgain] = await Promise.all([local.refetch(), drive.refetch()]);
      return { isError: localAgain.isError && driveAgain.isError };
    },
  };
}
