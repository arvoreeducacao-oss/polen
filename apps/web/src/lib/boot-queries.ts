import type { QueryClient } from "@tanstack/react-query";
import { matchPath } from "react-router";
import { driveStatusQuery } from "../screens/drive/api.ts";
import { warmDriveItem } from "../screens/drive/warm-item.ts";
import { companyApi, companyKeys } from "../screens/company/api.ts";
import { api } from "./api.ts";
import { keys } from "./queries.ts";

export const bootStaleMs = 5_000;

const standalonePaths = ["/unreachable", "/this-mac/", "/this-computer/", "/quick", "/apps/"];

export function opensTheShell(pathname: string): boolean {
  return !standalonePaths.some(
    (path) => pathname === path || pathname.startsWith(path.endsWith("/") ? path : `${path}/`),
  );
}

export function startBootQueries(client: QueryClient, pathname: string): void {
  if (!opensTheShell(pathname)) return;
  const quiet = (promise: Promise<void>) => void promise.catch(() => undefined);
  quiet(client.prefetchQuery({ queryKey: keys.me, queryFn: api.me, retry: false }));
  quiet(
    client.prefetchQuery({ queryKey: keys.preferences, queryFn: async () => (await api.preferences()).preferences }),
  );
  quiet(
    client.prefetchQuery({
      queryKey: keys.conversations("recent"),
      queryFn: async () => (await api.conversations({ limit: 40 })).conversations,
    }),
  );
  quiet(client.prefetchQuery({ queryKey: companyKeys.me, queryFn: companyApi.me, retry: false, staleTime: 60_000 }));
  quiet(client.prefetchQuery({ queryKey: keys.models, queryFn: api.models, staleTime: 30_000 }));
  quiet(
    client.prefetchQuery({ queryKey: keys.connections, queryFn: async () => (await api.connections()).connections }),
  );
  const itemId = matchPath("/drive/i/:itemId", pathname)?.params.itemId;
  if (!itemId) return;
  quiet(client.prefetchQuery(driveStatusQuery));
  warmDriveItem(client, itemId);
}
