import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";
import { hostname } from "node:os";
import { Hono } from "hono";
import { getDomain } from "tldts";
import { WebSocket } from "ws";
import { z } from "zod";
import { ComputerName, linkCode } from "@polen/identity";
import { DesktopId, deviceHeaders, signDesktopCall, signDesktopReturnState } from "@polen/identity/device";
import {
  CloudMessage,
  RelayBrowserLinkBody,
  RelayLinkBody,
  RelayLinkTokenResponse,
  desktopTakesAllowFromCloud,
  type ApprovalDecision,
  type ApprovalKind,
  type CompanyAccount,
  type CompanyServerMoveOutcome,
  type DesktopMessage,
  type RelayBrowserLink,
  type RelayLinkStatus,
  type RelayState,
} from "@polen/shared";
import type { ApprovalService } from "../approvals/service.ts";
import { parseJson } from "../http/validation.ts";
import type { KeyStore } from "../keystore/key-store.ts";
import type { SettingsService } from "../settings/service.ts";
import { brand } from "@polen/shared/brand";

const tokenKey = "relay-token";
export const deviceKeyName = "desktop-device-key";
export const browserLinkCallbackPath = "/relay/link/callback";
const browserLinkLifetimeMs = 5 * 60_000;

const WindowTicket = z.object({ url: z.string().max(2000) });
const GatewayRefusal = z.object({ error: z.enum(["unknown_device", "forbidden"]) });

const RelaySettings = z.object({
  serverUrl: z.string().nullable().default(null),
  computer: z.string().nullable().default(null),
  deviceId: z.string().nullable().default(null),
  removed: z.boolean().default(false),
});

type PendingBrowserLink = {
  serverUrl: string;
  url: string;
  state: string;
  verifier: string;
  privateKey: string;
  code: string;
  expiresAt: number;
};

export type BrowserLinkOutcome = "linked" | "expired" | "failed";

type TicketOutcome = { outcome: "ticket"; url: string } | { outcome: "unreachable" | "refused" };

export function sameSite(current: string, next: string): boolean {
  const before = new URL(current).hostname;
  const after = new URL(next).hostname;
  const site = (host: string) => getDomain(host, { allowPrivateDomains: true });
  const beforeSite = site(before);
  const afterSite = site(after);
  if (beforeSite === null || afterSite === null) return before === after;
  return beforeSite === afterSite;
}

export type DesktopSigner = {
  origin: string;
  sign: (method: string, target: string, body: Uint8Array | string) => string;
  returnState: (port: number, nonce: string) => string;
};

type LinkedDesktop = { computer: string; id: string };

function linkedDesktop(settings: Pick<z.infer<typeof RelaySettings>, "computer" | "deviceId">): LinkedDesktop | null {
  const computer = ComputerName.safeParse(settings.computer);
  const id = DesktopId.safeParse(settings.deviceId);
  return computer.success && id.success ? { computer: computer.data, id: id.data } : null;
}

export function deviceName(source = hostname()): string {
  const cleaned = [...source]
    .filter((char) => char >= " " && char !== "<" && char !== ">" && char !== "\u007f")
    .join("")
    .trim()
    .slice(0, 60)
    .trim();
  return cleaned || `${brand.name} desktop`;
}

function sameText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class DesktopUnlinked extends Error {
  constructor() {
    super("desktop_unlinked");
  }
}

export class RelayClient {
  private readonly approvals: ApprovalService;
  private readonly settings: SettingsService;
  private readonly keys: KeyStore;
  private readonly retryMs: number;
  private readonly idleMs: number;
  private readonly wakeWindowMs: number;
  private serverUrl: string | null = null;
  private desktop: LinkedDesktop | null = null;
  private signingKey: { stored: string; key: KeyObject } | null = null;
  private socket: WebSocket | null = null;
  private state: RelayState = "off";
  private retryTimer: NodeJS.Timeout | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private wakingSince: number | null = null;
  private stopListening: (() => void) | null = null;
  private pendingBrowserLink: PendingBrowserLink | null = null;
  private browserLinkFailed = false;
  private removed = false;
  private readonly linkListeners = new Set<() => void>();
  private readonly send: typeof fetch;
  private readonly now: () => number;
  private readonly incognito: (conversationId: string) => Promise<boolean>;
  private snapshots: Promise<void> = Promise.resolve();

  constructor(options: {
    approvals: ApprovalService;
    settings: SettingsService;
    keys: KeyStore;
    incognito?: (conversationId: string) => Promise<boolean>;
    retryMs?: number;
    idleMs?: number;
    wakeWindowMs?: number;
    send?: typeof fetch;
    now?: () => number;
  }) {
    this.approvals = options.approvals;
    this.settings = options.settings;
    this.keys = options.keys;
    this.send = options.send ?? fetch;
    this.now = options.now ?? Date.now;
    this.incognito = options.incognito ?? (async () => false);
    this.retryMs = options.retryMs ?? 5_000;
    this.idleMs = options.idleMs ?? 120_000;
    this.wakeWindowMs = options.wakeWindowMs ?? 180_000;
  }

  async start(): Promise<void> {
    const stored = await this.settings.read("relay", RelaySettings);
    this.serverUrl = stored.serverUrl;
    this.desktop = linkedDesktop(stored);
    this.removed = stored.removed;
    this.state = this.linked() ? "idle" : "off";
    this.stopListening = this.approvals.onChange(() => void this.evaluate());
    await this.evaluate();
  }

  desktopSigner(): DesktopSigner | null {
    const desktop = this.desktop;
    const origin = this.serverUrl;
    if (!desktop || !origin || !this.privateKey()) return null;
    const device = { kind: "desktop", computer: desktop.computer, id: desktop.id } as const;
    const currentKey = () => {
      const key = this.privateKey();
      if (!key || this.desktop !== desktop) throw new DesktopUnlinked();
      return key;
    };
    return {
      origin,
      sign: (method, target, body) => signDesktopCall({ privateKey: currentKey(), device, method, target, body }),
      returnState: (port, nonce) => signDesktopReturnState({ privateKey: currentKey(), device, port, nonce }),
    };
  }

  deviceConnection(path: string): { url: string; headers: Record<string, string> } | null {
    const serverUrl = this.serverUrl;
    const token = this.keys.get(tokenKey);
    const signer = this.desktopSigner();
    if (!serverUrl || !token || !signer) return null;
    return {
      url: `${serverUrl.replace(/^http/, "ws")}${path}`,
      headers: { authorization: `Bearer ${token}`, ...deviceHeaders(signer.sign("GET", path, "")) },
    };
  }

  companyOrigin(): string | null {
    return this.serverUrl && this.desktop && this.keys.get(deviceKeyName) ? this.serverUrl : null;
  }

  async windowTicket(next: string): Promise<TicketOutcome> {
    const serverUrl = this.companyOrigin();
    if (!serverUrl) return { outcome: "refused" };
    const ticket = await this.ticketFrom(serverUrl);
    if (ticket.outcome !== "ticket") return ticket;
    return { outcome: "ticket", url: `${ticket.url}&next=${encodeURIComponent(next)}` };
  }

  async moveServer(address: string): Promise<CompanyServerMoveOutcome> {
    const current = this.companyOrigin();
    const desktop = this.desktop;
    if (!current || !desktop) return "not_recognized";
    const next = new URL(address).origin;
    if (!sameSite(current, next)) return "other_site";
    const ticket = await this.ticketFrom(next);
    if (ticket.outcome === "refused") return "not_recognized";
    if (ticket.outcome === "unreachable") return "unreachable";
    if (this.desktop !== desktop || this.companyOrigin() !== current) return "not_recognized";
    if (next === current) return "moved";
    this.disconnect();
    this.serverUrl = next;
    await this.settings.write("relay", {
      serverUrl: next,
      computer: desktop.computer,
      deviceId: desktop.id,
      removed: false,
    });
    this.state = "idle";
    this.linkChanged();
    await this.evaluate();
    return "moved";
  }

  private async ticketFrom(serverUrl: string): Promise<TicketOutcome> {
    const token = this.keys.get(tokenKey);
    const signer = this.desktopSigner();
    if (!token || !signer) return { outcome: "refused" };
    const path = "/gateway/desktop/window-ticket";
    const response = await this.send(`${serverUrl}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...deviceHeaders(signer.sign("POST", path, "")) },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!response) return { outcome: "unreachable" };
    const answer: unknown = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403)
      return { outcome: GatewayRefusal.safeParse(answer).success ? "refused" : "unreachable" };
    const body = WindowTicket.safeParse(answer);
    const prefix = `${serverUrl}/gateway/desktop/window?ticket=`;
    if (!response.ok || !body.success || !body.data.url.startsWith(prefix)) return { outcome: "unreachable" };
    return { outcome: "ticket", url: body.data.url };
  }

  onLinkChange(listener: () => void): () => void {
    this.linkListeners.add(listener);
    return () => this.linkListeners.delete(listener);
  }

  private linkChanged(): void {
    for (const listener of this.linkListeners) listener();
  }

  private privateKey(): KeyObject | null {
    const stored = this.keys.get(deviceKeyName);
    if (!stored) return null;
    if (this.signingKey?.stored === stored) return this.signingKey.key;
    try {
      const key = createPrivateKey({ key: Buffer.from(stored, "base64"), format: "der", type: "pkcs8" });
      this.signingKey = { stored, key };
      return key;
    } catch {
      return null;
    }
  }

  status(): RelayLinkStatus {
    const pending = this.pendingBrowserLink;
    const linking =
      pending && pending.expiresAt > this.now()
        ? { code: pending.code, expiresAt: new Date(pending.expiresAt).toISOString() }
        : null;
    return {
      linked: this.linked(),
      serverUrl: this.serverUrl,
      state: this.state,
      linking,
      browserLinkFailed: this.browserLinkFailed,
    };
  }

  async link(body: RelayLinkBody): Promise<RelayLinkStatus> {
    this.disconnect();
    this.pendingBrowserLink = null;
    this.browserLinkFailed = false;
    this.serverUrl = new URL(body.serverUrl).origin;
    this.keys.set(tokenKey, body.token);
    this.keys.delete(deviceKeyName);
    this.desktop = null;
    await this.settings.write("relay", { serverUrl: this.serverUrl, computer: null, deviceId: null, removed: false });
    this.removed = false;
    this.state = "idle";
    this.linkChanged();
    await this.evaluate();
    return this.status();
  }

  startBrowserLink(body: RelayBrowserLinkBody, redirectUri: string): RelayBrowserLink {
    const serverUrl = new URL(body.serverUrl).origin;
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicKeyText = String(publicKey.export({ format: "jwk" }).x);
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(24).toString("base64url");
    const code = linkCode(publicKeyText, challenge);
    const expiresAt = this.now() + browserLinkLifetimeMs;
    const url = new URL("/gateway/devices/link", serverUrl);
    url.search = new URLSearchParams({
      challenge,
      public_key: publicKeyText,
      name: deviceName(),
      redirect_uri: redirectUri,
      state,
    }).toString();
    this.pendingBrowserLink = {
      serverUrl,
      url: url.toString(),
      state,
      verifier,
      privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
      code,
      expiresAt,
    };
    this.browserLinkFailed = false;
    return { url: url.toString(), code, expiresAt: new Date(expiresAt).toISOString() };
  }

  companyAccount(defaultServer: string | null): CompanyAccount {
    const pending = this.pendingBrowserLink;
    const live = pending && pending.expiresAt > this.now() ? pending : null;
    const status = live
      ? "linking"
      : this.linked() && this.keys.get(deviceKeyName)
        ? "linked"
        : this.browserLinkFailed
          ? "failed"
          : this.removed
            ? "removed"
            : "none";
    return {
      status,
      server: this.serverUrl,
      defaultServer,
      linking: live ? { code: live.code, url: live.url, expiresAt: new Date(live.expiresAt).toISOString() } : null,
    };
  }

  cancelBrowserLink(): RelayLinkStatus {
    this.pendingBrowserLink = null;
    this.browserLinkFailed = false;
    return this.status();
  }

  async finishBrowserLink(query: { code: string | undefined; state: string | undefined }): Promise<BrowserLinkOutcome> {
    const pending = this.pendingBrowserLink;
    if (!pending || !query.state || !query.code || !sameText(query.state, pending.state)) return "expired";
    this.pendingBrowserLink = null;
    if (pending.expiresAt <= this.now()) return "expired";
    let token: RelayLinkTokenResponse;
    try {
      const response = await this.send(`${pending.serverUrl}/gateway/devices/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: query.code, verifier: pending.verifier }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error("refused");
      token = RelayLinkTokenResponse.parse(await response.json());
    } catch {
      this.browserLinkFailed = true;
      return "failed";
    }
    this.disconnect();
    this.serverUrl = pending.serverUrl;
    this.keys.set(tokenKey, token.token);
    this.keys.set(deviceKeyName, pending.privateKey);
    await this.settings.write("relay", {
      serverUrl: pending.serverUrl,
      computer: token.computer,
      deviceId: token.device.id,
      removed: false,
    });
    this.desktop = linkedDesktop({ computer: token.computer, deviceId: token.device.id });
    this.browserLinkFailed = false;
    this.removed = false;
    this.state = "idle";
    this.linkChanged();
    await this.evaluate();
    return "linked";
  }

  async unlink(): Promise<RelayLinkStatus> {
    this.disconnect();
    this.pendingBrowserLink = null;
    this.keys.delete(tokenKey);
    this.keys.delete(deviceKeyName);
    this.serverUrl = null;
    this.desktop = null;
    await this.settings.write("relay", { serverUrl: null, computer: null, deviceId: null, removed: false });
    this.removed = false;
    this.state = "off";
    this.linkChanged();
    return this.status();
  }

  async markRemoved(): Promise<void> {
    if (!this.desktop) return;
    this.disconnect();
    this.pendingBrowserLink = null;
    this.keys.delete(tokenKey);
    this.keys.delete(deviceKeyName);
    this.desktop = null;
    this.removed = true;
    this.state = "off";
    this.linkChanged();
    await this.settings.write("relay", { serverUrl: this.serverUrl, computer: null, deviceId: null, removed: true });
  }

  close(): void {
    this.stopListening?.();
    this.disconnect();
  }

  private linked(): boolean {
    return Boolean(this.serverUrl && this.keys.get(tokenKey));
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.retryTimer = null;
    this.idleTimer = null;
  }

  private disconnect(): void {
    this.clearTimers();
    this.wakingSince = null;
    const socket = this.socket;
    this.socket = null;
    socket?.removeAllListeners();
    socket?.on("error", () => undefined);
    socket?.close();
  }

  private async evaluate(): Promise<void> {
    if (!this.linked() || this.state === "refused") return;
    const pending = await this.approvals.listPending();
    if (pending.length === 0) {
      if (this.socket && !this.idleTimer) {
        this.idleTimer = setTimeout(() => {
          this.disconnect();
          if (this.linked()) this.state = "idle";
        }, this.idleMs);
      }
      return;
    }
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.sendSnapshot();
      return;
    }
    if (!this.socket && !this.retryTimer) this.connect();
  }

  private retry(): void {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.evaluate();
    }, this.retryMs);
  }

  private connect(): void {
    const serverUrl = this.serverUrl;
    const token = this.keys.get(tokenKey);
    if (!serverUrl || !token) return;
    if (this.state !== "waking") this.state = "connecting";
    const socket = new WebSocket(`${serverUrl.replace(/^http/, "ws")}/gateway/relay/connect`, {
      headers: { authorization: `Bearer ${token}` },
      handshakeTimeout: 10_000,
    });
    this.socket = socket;
    socket.on("open", () => {
      this.state = "connected";
      this.wakingSince = null;
      this.sendSnapshot();
    });
    socket.on("unexpected-response", (_request, response) => {
      response.resume();
      this.socket = null;
      socket.removeAllListeners();
      socket.on("error", () => undefined);
      socket.terminate();
      if (response.statusCode === 401) {
        this.state = "refused";
        return;
      }
      if (response.statusCode === 503) void this.wake(serverUrl, token);
      else {
        this.state = "failed";
        this.retry();
      }
    });
    socket.on("message", (raw: Buffer) => void this.receive(raw));
    socket.on("error", () => undefined);
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.state = "idle";
      this.retry();
    });
  }

  private async wake(serverUrl: string, token: string): Promise<void> {
    this.wakingSince ??= Date.now();
    if (Date.now() - this.wakingSince > this.wakeWindowMs) {
      this.state = "failed";
      this.wakingSince = null;
      return;
    }
    this.state = "waking";
    const response = await fetch(`${serverUrl}/gateway/relay/wake`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (response?.status === 401) {
      this.state = "refused";
      return;
    }
    this.retry();
  }

  private sendSnapshot(): void {
    this.snapshots = this.snapshots.then(() => this.sendSnapshotNow()).catch(() => undefined);
  }

  private async sendSnapshotNow(): Promise<void> {
    const pending = await this.approvals.listPending();
    const approvals = await Promise.all(
      pending.slice(0, 50).map(async (approval) => ({
        ...approval,
        incognito: await this.incognito(approval.conversationId).catch(() => true),
      })),
    );
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const message: DesktopMessage = { type: "approvals", approvals };
    this.socket.send(JSON.stringify(message));
  }

  private async receive(raw: Buffer): Promise<void> {
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw.toString("utf8"));
    } catch {
      return;
    }
    const message = CloudMessage.safeParse(decoded);
    if (!message.success) return;
    const pending = this.approvals.pendingById(message.data.id);
    const decided =
      pending && relayMayDecide(pending.kind, message.data.decision)
        ? await this.approvals.decide(message.data.id, message.data.decision)
        : null;
    const reply: DesktopMessage = { type: "decided", id: message.data.id, ok: decided !== null };
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(reply));
  }
}

export function relayMayDecide(kind: ApprovalKind, decision: ApprovalDecision): boolean {
  return decision === "deny" || desktopTakesAllowFromCloud(kind);
}

export function relayLinkRoutes(client: RelayClient, baseUrl: () => string): Hono {
  const app = new Hono();
  app.get("/link", (c) => c.json({ link: client.status() }));
  app.put("/link", async (c) => c.json({ link: await client.link(await parseJson(c, RelayLinkBody)) }));
  app.delete("/link", async (c) => c.json({ link: await client.unlink() }));
  app.post("/browser-link", async (c) =>
    c.json({
      browserLink: client.startBrowserLink(
        await parseJson(c, RelayBrowserLinkBody),
        `${baseUrl()}${browserLinkCallbackPath}`,
      ),
    }),
  );
  app.delete("/browser-link", (c) => c.json({ link: client.cancelBrowserLink() }));
  return app;
}
