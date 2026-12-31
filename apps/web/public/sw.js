const shellCache = "polen-shell-v1";
const chatsCache = "polen-offline-chats-v1";
const legacyChatsCache = "moss-offline-chats-v1";
const cachePrefixes = ["polen-", "moss-"];
const keptCaches = [shellCache, chatsCache];
const shellApi = ["/api/me", "/api/connections", "/api/models", "/api/settings/preferences", "/api/company/me"];
const hashedPrefix = "/assets/";
const brandPrefix = "/icons/";
const staticFiles = ["/manifest.webmanifest", "/theme-boot.js", "/favicon.svg"];
const serverPrefixes = ["/api/", "/gateway/", "/auth/", "/screens-viewer/"];

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        adoptLegacyChats(names).then(() =>
          Promise.all(
            names.filter((name) => ownedCache(name) && !keptCaches.includes(name)).map((name) => caches.delete(name)),
          ),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function ownedCache(name) {
  return cachePrefixes.some((prefix) => name.startsWith(prefix));
}

function adoptLegacyChats(names) {
  if (!names.includes(legacyChatsCache)) return Promise.resolve();
  return Promise.all([caches.open(legacyChatsCache), caches.open(chatsCache)])
    .then(([from, to]) =>
      from.keys().then((requests) =>
        Promise.all(
          requests.map((request) =>
            to.match(request).then((existing) => {
              if (existing) return undefined;
              return from.match(request).then((response) => (response ? to.put(request, response) : undefined));
            }),
          ),
        ),
      ),
    )
    .catch(() => undefined);
}

function forgetEverything() {
  return caches.keys().then((names) => Promise.all(names.filter(ownedCache).map((name) => caches.delete(name))));
}

function cacheable(response, key) {
  if (!response.ok || response.redirected || response.type !== "basic") return false;
  return key !== "/" || (response.headers.get("content-type") || "").includes("text/html");
}

async function networkFirst(request, key) {
  try {
    const response = await fetch(request);
    if (response.status === 401) {
      await forgetEverything();
      return response;
    }
    if (cacheable(response, key)) {
      const cache = await caches.open(shellCache);
      await cache.put(key, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await (await caches.open(shellCache)).match(key);
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(shellCache);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (cacheable(response, null)) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (!serverPrefixes.some((prefix) => url.pathname.startsWith(prefix)))
      event.respondWith(networkFirst(request, "/"));
    return;
  }
  if (url.pathname.startsWith(hashedPrefix)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (!url.search && (staticFiles.includes(url.pathname) || url.pathname.startsWith(brandPrefix))) {
    event.respondWith(networkFirst(request, url.pathname));
    return;
  }
  if (!url.search && shellApi.includes(url.pathname)) event.respondWith(networkFirst(request, url.pathname));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/approvals";
  const url = target.startsWith("/") ? target : "/approvals";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) return open.navigate(url).then((client) => (client ?? open).focus());
      return self.clients.openWindow(url);
    }),
  );
});

function readPush(event) {
  try {
    return event.data ? event.data.json() : null;
  } catch {
    return null;
  }
}

function showsEveryPush() {
  const agent = (self.navigator && self.navigator.userAgent) || "";
  return /Safari\//.test(agent) && !/Chrome\/|Chromium\//.test(agent);
}

function watching(windows, url) {
  const target = new URL(url, self.location.origin).pathname;
  return windows.some(
    (client) => client.focused && client.visibilityState === "visible" && new URL(client.url).pathname === target,
  );
}

self.addEventListener("push", (event) => {
  const message = readPush(event);
  if (
    !message ||
    (message.type !== "approval" && message.type !== "task" && message.type !== "agent") ||
    typeof message.tag !== "string"
  )
    return;
  const url =
    typeof message.url === "string" && message.url.startsWith("/") && !message.url.startsWith("//")
      ? message.url
      : message.type === "task"
        ? "/"
        : message.type === "agent"
          ? "/agents"
          : "/approvals";
  const show = () =>
    self.registration.showNotification(String(message.title || ""), {
      body: String(message.body || ""),
      tag: message.tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url },
    });
  if (message.type === "task" || showsEveryPush()) {
    event.waitUntil(show());
    return;
  }
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => (watching(windows, url) ? undefined : show())),
  );
});
