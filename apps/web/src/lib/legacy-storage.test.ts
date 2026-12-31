import { describe, expect, it } from "vitest";
import {
  currentOfflineChatsCache,
  currentStorageKey,
  legacyOfflineChatsCache,
  migrateOfflineChatsCache,
  migrateStorage,
} from "./legacy-storage.ts";

function memoryStorage(initial: Record<string, string>) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("legacy storage keys", () => {
  it("maps each old prefix to the new one", () => {
    expect(currentStorageKey("moss-theme")).toBe("polen-theme");
    expect(currentStorageKey("moss.offline.blocked")).toBe("polen.offline.blocked");
    expect(currentStorageKey("moss:microphone")).toBe("polen:microphone");
    expect(currentStorageKey("polen-theme")).toBeNull();
    expect(currentStorageKey("screenbook.theme")).toBeNull();
  });

  it("moves old values to the new keys and drops the old ones", () => {
    const store = memoryStorage({
      "moss-theme": "dark",
      "moss.offline.blocked": "1",
      "moss.document.view.p1.art_1": "table",
      unrelated: "x",
    });
    expect(migrateStorage(store)).toBe(3);
    expect(Object.fromEntries(store.data)).toEqual({
      "polen-theme": "dark",
      "polen.offline.blocked": "1",
      "polen.document.view.p1.art_1": "table",
      unrelated: "x",
    });
  });

  it("keeps the value already saved under the new key", () => {
    const store = memoryStorage({ "moss-theme": "dark", "polen-theme": "light" });
    expect(migrateStorage(store)).toBe(0);
    expect(Object.fromEntries(store.data)).toEqual({ "polen-theme": "light" });
  });
});

describe("legacy offline chats cache", () => {
  function fakeCaches(initial: Record<string, Record<string, string>>) {
    const stores = new Map(Object.entries(initial).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
    const open = async (name: string) => {
      const entries = stores.get(name) ?? new Map<string, string>();
      stores.set(name, entries);
      return {
        keys: async () => [...entries.keys()].map((url) => url as unknown as Request),
        match: async (request: Request | string) => {
          const value = entries.get(String(request));
          return value === undefined ? undefined : (value as unknown as Response);
        },
        put: async (request: Request | string, response: Response) => {
          entries.set(String(request), response as unknown as string);
        },
      };
    };
    return {
      stores,
      keys: async () => [...stores.keys()],
      open,
      delete: async (name: string) => stores.delete(name),
    } as unknown as CacheStorage & { stores: Map<string, Map<string, string>> };
  }

  it("adopts the saved chats and deletes the old cache", async () => {
    const cacheStorage = fakeCaches({ [legacyOfflineChatsCache]: { "/chat/1": "one", "/chat/2": "two" } });
    await migrateOfflineChatsCache(cacheStorage);
    expect([...cacheStorage.stores.keys()]).toEqual([currentOfflineChatsCache]);
    expect(Object.fromEntries(cacheStorage.stores.get(currentOfflineChatsCache) ?? [])).toEqual({
      "/chat/1": "one",
      "/chat/2": "two",
    });
  });

  it("does nothing when there is no old cache", async () => {
    const cacheStorage = fakeCaches({ [currentOfflineChatsCache]: { "/chat/1": "one" } });
    await migrateOfflineChatsCache(cacheStorage);
    expect([...cacheStorage.stores.keys()]).toEqual([currentOfflineChatsCache]);
  });
});
