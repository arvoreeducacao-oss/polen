import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { Person } from "@polen/identity";
import {
  BrowserId,
  BrowserPublicKey,
  browserDevice,
  readBrowserDevice,
  verifyBrowserConnect,
  type BrowserPublicKey as BrowserKey,
} from "@polen/identity/browser";
import type { Computers } from "./computers.ts";
import type { DeviceNotifier } from "./device-notices.ts";
import type { PersonState, PersonStore } from "./push/store.ts";
import { DeviceName } from "./relay/devices.ts";
import { hasRequestMarker } from "@polen/shared";

export const browsersPath = "/gateway/browsers";
export const browserConnectPath = "/gateway/browser/connect";
export const browserEnginePath = "/api/user-browser/link";
export const browserLimit = 5;

export const LinkedBrowser = z.object({
  id: BrowserId,
  name: z.string().min(1).max(60),
  person: Person,
  publicKey: BrowserPublicKey,
  createdAt: z.string(),
  lastSeenAt: z.string().optional(),
});
export type LinkedBrowser = z.infer<typeof LinkedBrowser>;

const NewBrowser = z.object({ name: DeviceName, publicKey: BrowserPublicKey });

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
const seenEveryMs = 60 * 60_000;
const nonceMemory = 4096;

function newBrowserId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `brw_${[...bytes].map((byte) => alphabet[byte % alphabet.length]).join("")}`;
}

function readJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > 4096) {
        request.destroy();
        resolve(null);
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(null);
      }
    });
    request.on("error", () => resolve(null));
  });
}

export type BrowserAdmission =
  | { kind: "admitted"; computer: string; browser: LinkedBrowser }
  | { kind: "revoked"; code: 4401 | 4403 }
  | { kind: "refused" };

export function browserListItem(browser: LinkedBrowser) {
  return { id: browser.id, name: browser.name, createdAt: browser.createdAt, lastSeenAt: browser.lastSeenAt ?? null };
}

export function createBrowsers(options: {
  publicOrigin: string;
  store: PersonStore;
  computers: Computers;
  personOf: (request: IncomingMessage) => Promise<Person | null>;
  json: (response: ServerResponse, status: number, body: unknown) => void;
  disconnect?: (browserId: string) => void;
  notifyDevice?: DeviceNotifier;
  now?: () => Date;
}) {
  const now = options.now ?? (() => new Date());
  const { json } = options;
  const origin = new URL(options.publicOrigin);
  const connectUrl = `${origin.protocol === "https:" ? "wss:" : "ws:"}//${origin.host}${browserConnectPath}`;
  const usedNonces = new Map<string, number>();

  const firstUse = async (nonce: string, expiresAt: number) => {
    const current = Math.floor(now().getTime() / 1000);
    for (const [seen, until] of usedNonces) if (until < current) usedNonces.delete(seen);
    if (usedNonces.has(nonce) || usedNonces.size >= nonceMemory) return false;
    usedNonces.set(nonce, expiresAt);
    return true;
  };

  const fromPage = (request: IncomingMessage) =>
    request.headers.origin === options.publicOrigin && hasRequestMarker((name) => request.headers[name]);

  const rememberSeen = (computer: string, browser: LinkedBrowser) => {
    const at = now();
    const seenAt = Date.parse(browser.lastSeenAt ?? "");
    if (!Number.isNaN(seenAt) && at.getTime() - seenAt < seenEveryMs) return;
    void options.store
      .update(computer, (current) => ({
        ...current,
        browsers: current.browsers.map((item) =>
          item.id === browser.id ? { ...item, lastSeenAt: at.toISOString() } : item,
        ),
      }))
      .catch(() => undefined);
  };

  const admit = async (request: IncomingMessage): Promise<BrowserAdmission> => {
    const target = request.url ?? "/";
    const device = new URL(target, options.publicOrigin).searchParams.get("device") ?? "";
    const named = readBrowserDevice(device);
    if (!named) return { kind: "refused" };
    const state: PersonState = await options.store.read(named.computer);
    const browser = state.browsers.find((item) => item.id === named.id);
    if (!browser || options.computers.nameFor(browser.person) !== named.computer)
      return { kind: "revoked", code: 4401 };
    if (state.blocked) return { kind: "revoked", code: 4403 };
    const check = await verifyBrowserConnect({
      host: origin.host,
      target,
      publicKeyFor: async (signed): Promise<BrowserKey | null> => (signed === device ? browser.publicKey : null),
      firstUse,
      nowSeconds: Math.floor(now().getTime() / 1000),
    });
    if (!check.ok) return { kind: "refused" };
    rememberSeen(named.computer, browser);
    return { kind: "admitted", computer: named.computer, browser };
  };

  const route = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname !== browsersPath && !url.pathname.startsWith(`${browsersPath}/`)) return false;
    const person = await options.personOf(request);
    if (!person) {
      json(response, 401, { error: "signed_out" });
      return true;
    }
    const computer = options.computers.nameFor(person);
    if (url.pathname === browsersPath && request.method === "GET") {
      const { browsers } = await options.store.read(computer);
      json(response, 200, { browsers: browsers.map(browserListItem) });
      return true;
    }
    if (!fromPage(request)) {
      json(response, 403, { error: "forbidden" });
      return true;
    }
    if (url.pathname === browsersPath && request.method === "POST") {
      const body = NewBrowser.safeParse(await readJson(request));
      if (!body.success) {
        json(response, 400, { error: "invalid_browser" });
        return true;
      }
      const browser: LinkedBrowser = {
        id: newBrowserId(),
        name: body.data.name,
        person,
        publicKey: body.data.publicKey,
        createdAt: now().toISOString(),
      };
      let full = false;
      await options.store.update(computer, (current) => {
        full = current.browsers.length >= browserLimit;
        return full ? current : { ...current, browsers: [...current.browsers, browser] };
      });
      if (full) {
        json(response, 409, { error: "too_many_browsers" });
        return true;
      }
      options.notifyDevice?.({
        email: person.email,
        device: { id: `browser:${browser.id}`, kind: "browser", name: browser.name },
        at: now(),
      });
      json(response, 201, {
        browser: browserListItem(browser),
        device: browserDevice(computer, browser.id),
        url: connectUrl,
      });
      return true;
    }
    const id = url.pathname.slice(browsersPath.length + 1);
    if (request.method === "DELETE" && BrowserId.safeParse(id).success) {
      await options.store.update(computer, (current) => ({
        ...current,
        browsers: current.browsers.filter((browser) => browser.id !== id),
      }));
      options.disconnect?.(id);
      json(response, 200, { ok: true });
      return true;
    }
    json(response, 404, { error: "not_found" });
    return true;
  };

  return { route, admit, connectUrl };
}
