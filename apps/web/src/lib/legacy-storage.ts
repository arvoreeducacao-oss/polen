const legacyPrefixes = [
  { legacy: "moss.", current: "polen." },
  { legacy: "moss-", current: "polen-" },
  { legacy: "moss:", current: "polen:" },
] as const;

export const legacyOfflineChatsCache = "moss-offline-chats-v1";
export const currentOfflineChatsCache = "polen-offline-chats-v1";

export function currentStorageKey(key: string): string | null {
  for (const { legacy, current } of legacyPrefixes) {
    if (key.startsWith(legacy)) return `${current}${key.slice(legacy.length)}`;
  }
  return null;
}

export function migrateStorage(store: Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">): number {
  const legacyKeys: string[] = [];
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (key !== null && currentStorageKey(key) !== null) legacyKeys.push(key);
  }
  let moved = 0;
  for (const key of legacyKeys) {
    const next = currentStorageKey(key);
    if (next === null) continue;
    const value = store.getItem(key);
    if (value !== null && store.getItem(next) === null) {
      store.setItem(next, value);
      moved += 1;
    }
    store.removeItem(key);
  }
  return moved;
}

export async function migrateOfflineChatsCache(cacheStorage: CacheStorage): Promise<void> {
  const names = await cacheStorage.keys();
  if (!names.includes(legacyOfflineChatsCache)) return;
  const from = await cacheStorage.open(legacyOfflineChatsCache);
  const to = await cacheStorage.open(currentOfflineChatsCache);
  for (const request of await from.keys()) {
    if (await to.match(request)) continue;
    const response = await from.match(request);
    if (response) await to.put(request, response);
  }
  await cacheStorage.delete(legacyOfflineChatsCache);
}

export function migrateLegacyStorage(
  scope: Pick<Window, "localStorage" | "sessionStorage"> & { caches?: CacheStorage },
): void {
  for (const getStore of [() => scope.localStorage, () => scope.sessionStorage]) {
    try {
      migrateStorage(getStore());
    } catch {
      continue;
    }
  }
  if (scope.caches) migrateOfflineChatsCache(scope.caches).catch(() => undefined);
}

if (typeof window !== "undefined") migrateLegacyStorage(window);
