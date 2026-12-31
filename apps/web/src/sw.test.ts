import { describe, expect, it, vi } from "vitest";
import worker from "../public/sw.js?raw";

const origin = "https://polen.example.com";

type FakeResponse = {
  ok: boolean;
  status: number;
  redirected: boolean;
  type: string;
  headers: Headers;
  body: string;
  clone: () => FakeResponse;
};
type FakeRequest = { method: string; url: string; mode: string };
type Handler = (event: Record<string, unknown>) => void;

function response(body: string, init: { status?: number; type?: string; contentType?: string } = {}): FakeResponse {
  const status = init.status ?? 200;
  const value: FakeResponse = {
    ok: status >= 200 && status < 300,
    status,
    redirected: false,
    type: init.type ?? "basic",
    headers: new Headers({ "content-type": init.contentType ?? "application/json" }),
    body,
    clone: () => value,
  };
  return value;
}

function keyOf(key: string | FakeRequest): string {
  const url = new URL(typeof key === "string" ? key : key.url, origin);
  return `${url.pathname}${url.search}`;
}

type FakeWindow = { url: string; focused: boolean; visibilityState: "visible" | "hidden" };

function setup(
  fetchImpl: (request: FakeRequest) => Promise<FakeResponse>,
  options: { windows?: FakeWindow[]; userAgent?: string } = {},
) {
  const shown: { title: string; tag: string; url: string }[] = [];
  const stores = new Map<string, Map<string, FakeResponse>>();
  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, FakeResponse>();
      stores.set(name, store);
      return {
        match: async (key: string | FakeRequest) => store.get(keyOf(key)),
        put: async (key: string | FakeRequest, value: FakeResponse) => void store.set(keyOf(key), value),
        delete: async (key: string | FakeRequest) => store.delete(keyOf(key)),
        keys: async () => [...store.keys()],
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const handlers = new Map<string, Handler>();
  const self = {
    location: { origin },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    skipWaiting: vi.fn(),
    navigator: { userAgent: options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0 Safari/537.36" },
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => options.windows ?? []),
    },
    registration: {
      showNotification: vi.fn(async (title: string, init: { tag: string; data: { url: string } }) => {
        shown.push({ title, tag: init.tag, url: init.data.url });
      }),
    },
  };
  new Function("self", "caches", "fetch", worker)(self, caches, fetchImpl);

  const request = async (path: string, init: { method?: string; mode?: string } = {}) => {
    let responded: Promise<FakeResponse> | null = null;
    handlers.get("fetch")?.({
      request: { method: init.method ?? "GET", url: `${origin}${path}`, mode: init.mode ?? "cors" },
      respondWith: (value: Promise<FakeResponse>) => {
        responded = value;
      },
    });
    return responded === null ? null : await (responded as Promise<FakeResponse>);
  };
  const activate = async () => {
    let waiting: Promise<unknown> = Promise.resolve();
    handlers.get("activate")?.({ waitUntil: (value: Promise<unknown>) => (waiting = value) });
    await waiting;
  };
  const push = async (message: unknown) => {
    let waiting: Promise<unknown> = Promise.resolve();
    handlers.get("push")?.({
      data: { json: () => message },
      waitUntil: (value: Promise<unknown>) => (waiting = value),
    });
    await waiting;
  };
  return { stores, caches, request, activate, push, shown };
}

describe("service worker offline shell", () => {
  it("serves the last app page when a navigation can't reach the server", async () => {
    let online = true;
    const sw = setup(async () => {
      if (!online) throw new TypeError("offline");
      return response("<html>moss</html>", { contentType: "text/html" });
    });
    expect((await sw.request("/c/chat_1", { mode: "navigate" }))?.body).toBe("<html>moss</html>");
    online = false;
    expect((await sw.request("/files", { mode: "navigate" }))?.body).toBe("<html>moss</html>");
  });

  it("never keeps sign-in pages or non-HTML answers as the app page", async () => {
    const sw = setup(async () => response("{}", { contentType: "application/json" }));
    expect(await sw.request("/gateway/sign-in", { mode: "navigate" })).toBeNull();
    expect(await sw.request("/auth/sign-in?code=x", { mode: "navigate" })).toBeNull();
    await sw.request("/", { mode: "navigate" });
    expect(sw.stores.get("polen-shell-v1")?.has("/") ?? false).toBe(false);
  });

  it("answers the account basics from the copy when offline, and leaves chats to the page", async () => {
    let online = true;
    const fetcher = vi.fn(async () => {
      if (!online) throw new TypeError("offline");
      return response('{"mode":"server"}');
    });
    const sw = setup(fetcher);
    await sw.request("/api/me");
    online = false;
    expect((await sw.request("/api/me"))?.body).toBe('{"mode":"server"}');
    expect(await sw.request("/api/conversations/chat_1")).toBeNull();
    expect(await sw.request("/api/conversations?limit=40")).toBeNull();
    expect(await sw.request("/api/me", { method: "POST" })).toBeNull();
  });

  it("forgets every saved copy when the session is gone", async () => {
    let status = 200;
    const sw = setup(async () => response("{}", { status }));
    await sw.request("/api/me");
    await (await sw.caches.open("polen-offline-chats-v1")).put("/offline/chats/chat_1", response("{}"));
    status = 401;
    expect((await sw.request("/api/me"))?.status).toBe(401);
    expect(await sw.caches.keys()).toEqual([]);
  });

  it("picks up a new icon or theme file from the server and keeps the copy for offline", async () => {
    let online = true;
    let icon = "flower";
    const sw = setup(async () => {
      if (!online) throw new TypeError("offline");
      return response(icon, { contentType: "image/svg+xml" });
    });
    for (const path of ["/favicon.svg", "/icons/favicon-32.png", "/theme-boot.js", "/manifest.webmanifest"]) {
      icon = "flower";
      expect((await sw.request(path))?.body).toBe("flower");
      icon = "seal";
      expect((await sw.request(path))?.body).toBe("seal");
      online = false;
      expect((await sw.request(path))?.body).toBe("seal");
      online = true;
    }
  });

  it("keeps serving hashed build files from the copy", async () => {
    const fetcher = vi.fn(async () => response("bundle", { contentType: "text/javascript" }));
    const sw = setup(fetcher);
    await sw.request("/assets/index-abc123.js");
    await sw.request("/assets/index-abc123.js");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("drops older Pólen caches on update and keeps the current ones", async () => {
    const sw = setup(async () => response("{}"));
    for (const name of ["moss-shell-v1", "polen-shell-v0", "polen-shell-v1", "polen-offline-chats-v1", "other-app"])
      await sw.caches.open(name);
    await sw.activate();
    expect((await sw.caches.keys()).sort()).toEqual(["other-app", "polen-offline-chats-v1", "polen-shell-v1"]);
  });

  it("moves the chats saved under the old cache name into the new cache before dropping the old one", async () => {
    const sw = setup(async () => response("{}"));
    const legacy = await sw.caches.open("moss-offline-chats-v1");
    await legacy.put("/offline/chats/chat_1", response("one"));
    await legacy.put("/offline/chats/chat_2", response("two"));
    await (await sw.caches.open("polen-offline-chats-v1")).put("/offline/chats/chat_2", response("newer"));
    await sw.activate();
    expect((await sw.caches.keys()).sort()).toEqual(["polen-offline-chats-v1"]);
    const current = await sw.caches.open("polen-offline-chats-v1");
    expect((await current.match("/offline/chats/chat_1"))?.body).toBe("one");
    expect((await current.match("/offline/chats/chat_2"))?.body).toBe("newer");
  });

  it("forgets the saved copies under the old cache name too when the session is gone", async () => {
    let status = 200;
    const sw = setup(async () => response("{}", { status }));
    await sw.request("/api/me");
    await (await sw.caches.open("moss-offline-chats-v1")).put("/offline/chats/chat_1", response("{}"));
    status = 401;
    await sw.request("/api/me");
    expect(await sw.caches.keys()).toEqual([]);
  });
});

describe("service worker notifications", () => {
  const approval = {
    type: "approval",
    tag: "apr_northwind",
    title: "Needs your OK",
    body: "Run this command? In Quote builder.",
    url: "/c/chat_1#approval",
  };
  const looking = (url: string, focused = true): FakeWindow => ({
    url: `${origin}${url}`,
    focused,
    visibilityState: focused ? "visible" : "hidden",
  });
  const offline = async () => response("{}");

  it("shows one notification per request, tagged with the request", async () => {
    const sw = setup(offline, { windows: [looking("/files")] });
    await sw.push(approval);
    expect(sw.shown).toEqual([{ title: "Needs your OK", tag: "apr_northwind", url: "/c/chat_1#approval" }]);
  });

  it("stays quiet for the chat the person is looking at in a focused window", async () => {
    const sw = setup(offline, { windows: [looking("/c/chat_1")] });
    await sw.push(approval);
    expect(sw.shown).toEqual([]);
  });

  it("still shows it when that chat is open in a window in the background", async () => {
    const sw = setup(offline, { windows: [looking("/c/chat_1", false), looking("/c/chat_2")] });
    await sw.push(approval);
    expect(sw.shown).toHaveLength(1);
  });

  it("shows what the person's agent wrote unless that subject is open and focused", async () => {
    const agent = {
      type: "agent",
      tag: "agent_msg_1",
      title: "Your agent answered",
      body: "Feedback",
      url: "/agents/me/subjects/subj_1",
    };
    const watching = setup(offline, { windows: [looking("/agents/me/subjects/subj_1")] });
    await watching.push(agent);
    expect(watching.shown).toEqual([]);
    const away = setup(offline, { windows: [looking("/files")] });
    await away.push(agent);
    expect(away.shown).toEqual([
      { title: "Your agent answered", tag: "agent_msg_1", url: "/agents/me/subjects/subj_1" },
    ]);
  });

  it("always shows it on Safari, which drops the subscription after pushes with no notification", async () => {
    const sw = setup(offline, {
      windows: [looking("/c/chat_1")],
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1",
    });
    await sw.push(approval);
    expect(sw.shown).toHaveLength(1);
  });
});
