import { z } from "zod";
import type { GitHubDevice, GitHubStatus } from "@polen/shared";
import type { KeyStore } from "../../../keystore/key-store.ts";

const tokenKey = "github:token";
const loginKey = "github:login";
const expiresKey = "github:expires";
const refreshKey = "github:refresh";
const refreshExpiresKey = "github:refresh_expires";
const usableMarginMs = 60_000;
const refreshMarginMs = 5 * 60_000;

const DeviceCode = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_uri: z.url({ protocol: /^https$/ }),
  expires_in: z.number().int().positive(),
  interval: z.number().int().positive().default(5),
});

const IssuedToken = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  refresh_token_expires_in: z.number().int().positive().optional(),
});
type IssuedToken = z.infer<typeof IssuedToken>;

const TokenReply = z.union([
  IssuedToken,
  z.object({ error: z.string(), interval: z.number().int().positive().optional() }),
]);

const User = z.object({ login: z.string().min(1) });

const githubKeys = [tokenKey, loginKey, expiresKey, refreshKey, refreshExpiresKey];
const refreshing = new WeakMap<object, Promise<string | null>>();

function expiresAt(keys: Pick<KeyStore, "get">, name: string): number {
  return Number(keys.get(name) ?? Number.POSITIVE_INFINITY);
}

function storeIssued(keys: KeyStore, issued: IssuedToken, now: number): void {
  keys.set(tokenKey, issued.access_token);
  if (issued.expires_in) keys.set(expiresKey, String(now + issued.expires_in * 1000));
  else keys.delete(expiresKey);
  if (issued.refresh_token) keys.set(refreshKey, issued.refresh_token);
  else keys.delete(refreshKey);
  if (issued.refresh_token && issued.refresh_token_expires_in)
    keys.set(refreshExpiresKey, String(now + issued.refresh_token_expires_in * 1000));
  else keys.delete(refreshExpiresKey);
}

function forgetGitHub(keys: KeyStore): void {
  for (const name of githubKeys) keys.delete(name);
}

export function linkedGitHubToken(keys: Pick<KeyStore, "get">, now = Date.now()): string | null {
  const token = keys.get(tokenKey);
  return token && now < expiresAt(keys, expiresKey) - usableMarginMs ? token : null;
}

function canRefresh(keys: Pick<KeyStore, "get">, now: number): boolean {
  return keys.get(refreshKey) !== null && now < expiresAt(keys, refreshExpiresKey) - usableMarginMs;
}

export function gitHubLinked(keys: Pick<KeyStore, "get">, now = Date.now()): boolean {
  return linkedGitHubToken(keys, now) !== null || canRefresh(keys, now);
}

export type GitHubRefreshOptions = {
  keys: KeyStore;
  clientId: string | null;
  fetch?: typeof fetch;
  web?: string;
  now?: () => number;
};

async function refreshGitHub(options: GitHubRefreshOptions, refreshToken: string): Promise<string | null> {
  const now = options.now ?? Date.now;
  const web = options.web ?? "https://github.com";
  const response = await (options.fetch ?? fetch)(`${web}/login/oauth/access_token`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: options.clientId ?? "",
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).toString(),
  }).catch(() => null);
  const reply = TokenReply.safeParse(response ? await response.json().catch(() => null) : null);
  if (!reply.success) return linkedGitHubToken(options.keys, now());
  if ("access_token" in reply.data) {
    if (options.keys.get(refreshKey) !== refreshToken) return linkedGitHubToken(options.keys, now());
    storeIssued(options.keys, reply.data, now());
    return reply.data.access_token;
  }
  if (reply.data.error === "bad_refresh_token" && options.keys.get(refreshKey) === refreshToken)
    forgetGitHub(options.keys);
  return linkedGitHubToken(options.keys, now());
}

export async function freshGitHubToken(options: GitHubRefreshOptions): Promise<string | null> {
  const now = (options.now ?? Date.now)();
  const token = options.keys.get(tokenKey);
  if (token && now < expiresAt(options.keys, expiresKey) - refreshMarginMs) return token;
  const refreshToken = options.keys.get(refreshKey);
  if (!refreshToken || !options.clientId || !canRefresh(options.keys, now)) return linkedGitHubToken(options.keys, now);
  const running = refreshing.get(options.keys);
  if (running) return running;
  const started = refreshGitHub(options, refreshToken).finally(() => refreshing.delete(options.keys));
  refreshing.set(options.keys, started);
  return started;
}

export class GitHubError extends Error {
  readonly code: "unavailable" | "upstream";
  constructor(code: "unavailable" | "upstream") {
    super(code);
    this.code = code;
  }
}

export class GitHubAccount {
  private readonly keys: KeyStore;
  private readonly clientId: string | null;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly web: string;
  private readonly api: string;
  private readonly onLinked: (() => Promise<void>) | null;
  private flow = 0;
  private waiting = false;

  constructor(options: {
    keys: KeyStore;
    clientId: string | null;
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    web?: string;
    api?: string;
    onLinked?: () => Promise<void>;
  }) {
    this.keys = options.keys;
    this.clientId = options.clientId;
    this.fetch = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.web = options.web ?? "https://github.com";
    this.api = options.api ?? "https://api.github.com";
    this.onLinked = options.onLinked ?? null;
  }

  token(): Promise<string | null> {
    return freshGitHubToken({ keys: this.keys, clientId: this.clientId, fetch: this.fetch, web: this.web });
  }

  status(): GitHubStatus {
    const connected = gitHubLinked(this.keys);
    return {
      available: this.clientId !== null,
      connected,
      login: connected ? this.keys.get(loginKey) : null,
      waiting: this.waiting,
    };
  }

  async startDevice(): Promise<GitHubDevice> {
    if (!this.clientId) throw new GitHubError("unavailable");
    const response = await this.fetch(`${this.web}/login/device/code`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.clientId, scope: "repo" }).toString(),
    }).catch(() => null);
    const parsed = DeviceCode.safeParse(response?.ok ? await response.json().catch(() => null) : null);
    if (!parsed.success) throw new GitHubError("upstream");
    const flow = ++this.flow;
    const expiresAt = Date.now() + parsed.data.expires_in * 1000;
    this.waiting = true;
    void this.poll(flow, parsed.data.device_code, parsed.data.interval, expiresAt).finally(() => {
      if (this.flow === flow) this.waiting = false;
    });
    return {
      userCode: parsed.data.user_code,
      verificationUri: parsed.data.verification_uri,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  signOut(): void {
    this.flow += 1;
    this.waiting = false;
    forgetGitHub(this.keys);
  }

  private async poll(flow: number, deviceCode: string, interval: number, expiresAt: number): Promise<void> {
    let wait = interval;
    while (this.flow === flow && Date.now() < expiresAt) {
      await this.sleep(wait * 1000);
      if (this.flow !== flow || !this.clientId) return;
      const response = await this.fetch(`${this.web}/login/oauth/access_token`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: this.clientId,
          device_code: deviceCode,
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        }).toString(),
      }).catch(() => null);
      const reply = TokenReply.safeParse(response ? await response.json().catch(() => null) : null);
      if (!reply.success) continue;
      if ("access_token" in reply.data) {
        const login = await this.login(reply.data.access_token);
        if (this.flow !== flow || !login) return;
        storeIssued(this.keys, reply.data, Date.now());
        this.keys.set(loginKey, login);
        void this.onLinked?.().catch(() => undefined);
        return;
      }
      if (reply.data.error === "authorization_pending") continue;
      if (reply.data.error === "slow_down") {
        wait = reply.data.interval ?? wait + 5;
        continue;
      }
      return;
    }
  }

  private async login(token: string): Promise<string | null> {
    const response = await this.fetch(`${this.api}/user`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "polen" },
    }).catch(() => null);
    const user = User.safeParse(response?.ok ? await response.json().catch(() => null) : null);
    return user.success ? user.data.login : null;
  }
}
