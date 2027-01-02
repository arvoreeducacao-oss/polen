import { afterEach, describe, expect, it, vi } from "vitest";
import { answeredByGateway, answeredByHeader, type Conversation } from "@polen/shared";
import { ApiError, request } from "./api.ts";
import { computerState, resetComputerForTests, setComputerState } from "./computer.ts";
import { offlineChatsCache, readChatOffline, readSavedChats, saveChatOffline } from "./offline-store.ts";

const conversation: Conversation = {
  id: "chat_1",
  title: "Quarterly plan",
  kind: "chat",
  projectId: null,
  model: null,
  effort: null,
  pinned: false,
  incognito: false,
  archivedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

function fakeBrowser(answer: () => Response) {
  const kept = new Map<string, string>();
  const stores = new Map<string, Map<string, Response>>();
  const visited: string[] = [];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  vi.stubGlobal("caches", {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        put: async (key: string, value: Response) => void store.set(key, value),
        match: async (key: string) => store.get(key)?.clone(),
        delete: async (key: string) => store.delete(key),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  });
  vi.stubGlobal("window", {
    location: { pathname: "/c/chat_1", search: "", assign: (to: string) => visited.push(to) },
  });
  vi.stubGlobal("fetch", async () => answer());
  return { stores, visited };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetComputerForTests();
});

describe("a session that ends while the app is open", () => {
  it.each(["x-polen-sign-in", "x-moss-sign-in"])(
    "wipes the chats kept for offline reading before sending the person to sign in (%s)",
    async (signInHeaderName) => {
      const { stores, visited } = fakeBrowser(
        () =>
          new Response(JSON.stringify({ error: "signed_out" }), {
            status: 401,
            headers: { "content-type": "application/json", [signInHeaderName]: "/gateway/sign-in" },
          }),
      );
      await saveChatOffline({ conversation, messages: [] }, Date.now());
      expect(readSavedChats(Date.now())).toHaveLength(1);
      expect(stores.has(offlineChatsCache)).toBe(true);

      const refused = await request("/api/me").catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(ApiError);
      expect((refused as ApiError).status).toBe(401);
      expect(readSavedChats(Date.now())).toEqual([]);
      expect(stores.has(offlineChatsCache)).toBe(false);
      expect(await readChatOffline("chat_1")).toBeNull();
      expect(visited).toEqual(["/gateway/sign-in?next=%2Fc%2Fchat_1"]);
    },
  );

  it("keeps the offline chats when a request fails for another reason", async () => {
    const { stores } = fakeBrowser(() => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
    await saveChatOffline({ conversation, messages: [] }, Date.now());
    await request("/api/me").catch(() => undefined);
    expect(readSavedChats(Date.now())).toHaveLength(1);
    expect(stores.has(offlineChatsCache)).toBe(true);
  });
});

describe("an answer with no body", () => {
  it("counts a 204 as done instead of failing to read it", async () => {
    fakeBrowser(() => new Response(null, { status: 204 }));
    await expect(
      request<void>("/api/company/admin/devices/session%3Aone", { method: "DELETE" }),
    ).resolves.toBeUndefined();
  });
});

describe("answers while the computer starts", () => {
  const starting = () => new Response(JSON.stringify({ error: "computer_starting" }), { status: 503 });
  const fine = (headers: Record<string, string> = {}) => new Response(JSON.stringify({ ok: true }), { headers });

  it("does not take an answer that never reached the computer as the computer being up", async () => {
    fakeBrowser(() => fine({ [answeredByHeader]: answeredByGateway }));
    resetComputerForTests(async () => null);
    setComputerState("starting");
    await request("/api/drive/mine");
    expect(computerState()).toBe("starting");
  });

  it("takes an answer from the computer as the computer being up", async () => {
    fakeBrowser(() => fine());
    resetComputerForTests(async () => null);
    setComputerState("starting");
    await request("/api/conversations");
    expect(computerState()).toBe("ready");
  });

  it("holds an image sent early until the computer is up, and refuses another write right away", async () => {
    const answers = [starting(), fine(), starting()];
    fakeBrowser(() => answers.shift() ?? fine());
    resetComputerForTests(async () => null);
    const sent = request("/api/files", { method: "POST", body: "image" }, { waitsForComputer: true });
    await expect.poll(computerState).toBe("starting");
    setComputerState("ready");
    await expect(sent).resolves.toEqual({ ok: true });
    await expect(request("/api/tasks", { method: "POST" })).rejects.toMatchObject({ code: "computer_starting" });
  });
});
