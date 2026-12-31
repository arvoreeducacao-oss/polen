import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import type { GitJob } from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../../approvals/service.ts";
import type { KeyStore } from "../../../keystore/key-store.ts";
import { gitReadTools, gitTools } from "../git-tools.ts";
import { GitPublisher } from "../publish.ts";
import { GitReader } from "../read.ts";
import type { CodeSessionRow } from "../schema.ts";
import { freshGitHubToken, GitHubAccount, gitHubLinked } from "./account.ts";
import { GitHubApi, githubRepository, parseGitHubRepository, summarizeCheckRuns } from "./api.ts";
import { readReceivePackHead, readReportStatus } from "./pkt-line.ts";
import { startGitProxy } from "./proxy.ts";
import { PushTickets, ReadTickets } from "./tickets.ts";
import { brand } from "@polen/shared/brand";

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const gitEnvironment = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Iara",
  GIT_AUTHOR_EMAIL: "iara@northwind.example",
  GIT_COMMITTER_NAME: "Iara",
  GIT_COMMITTER_EMAIL: "iara@northwind.example",
};

function git(cwd: string, ...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, env: gitEnvironment }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      resolve({ code, stdout, stderr });
    });
  });
}

function pkt(line: string): string {
  return (line.length + 4).toString(16).padStart(4, "0") + line;
}

class MemoryKeys implements KeyStore {
  readonly values = new Map<string, string>();
  get(name: string): string | null {
    return this.values.get(name) ?? null;
  }
  set(name: string, value: string): void {
    this.values.set(name, value);
  }
  delete(name: string): void {
    this.values.delete(name);
  }
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

type Seen = { authorization: string | undefined; path: string; headers: Record<string, unknown> };

function fakeGitHub(root: string, seen: Seen[]): Server {
  return createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://github.invalid");
    seen.push({ authorization: request.headers.authorization, path: url.pathname, headers: { ...request.headers } });
    const length = request.headers["content-length"];
    const protocol = request.headers["git-protocol"];
    const encoding = request.headers["content-encoding"];
    const child = spawn("git", ["http-backend"], {
      env: {
        ...gitEnvironment,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: "1",
        REMOTE_USER: "moss",
        REQUEST_METHOD: request.method ?? "GET",
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        CONTENT_TYPE: request.headers["content-type"] ?? "",
        ...(typeof length === "string" ? { CONTENT_LENGTH: length } : {}),
        ...(typeof protocol === "string" ? { HTTP_GIT_PROTOCOL: protocol } : {}),
        ...(typeof encoding === "string" ? { HTTP_CONTENT_ENCODING: encoding } : {}),
      },
    });
    request.pipe(child.stdin);
    let buffered = Buffer.alloc(0);
    let started = false;
    child.stdout.on("data", (chunk: Buffer) => {
      if (started) {
        response.write(chunk);
        return;
      }
      buffered = Buffer.concat([buffered, chunk]);
      const crlf = buffered.indexOf("\r\n\r\n");
      const lf = buffered.indexOf("\n\n");
      const cut = crlf >= 0 ? crlf : lf;
      if (cut < 0) return;
      const headers: Record<string, string> = {};
      let status = 200;
      for (const line of buffered.subarray(0, cut).toString().split(/\r?\n/)) {
        const at = line.indexOf(":");
        if (at < 0) continue;
        const name = line.slice(0, at).trim();
        const value = line.slice(at + 1).trim();
        if (name.toLowerCase() === "status") status = Number.parseInt(value, 10);
        else headers[name] = value;
      }
      response.writeHead(status, headers);
      response.write(buffered.subarray(cut + (crlf >= 0 ? 4 : 2)));
      started = true;
    });
    child.stdout.on("end", () => response.end());
  });
}

async function setup(options: { ttlMs?: number; maxPushBytes?: number; maxReadRequestBytes?: number } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-github-")));
  const root = join(base, "github");
  mkdirSync(join(root, "northwind"), { recursive: true });
  await git(base, "init", "-q", "--bare", join(root, "northwind", "billing-api.git"));
  const work = join(base, "billing-api");
  mkdirSync(work);
  await git(work, "init", "-q", "-b", "main");
  writeFileSync(join(work, "totals.ts"), "export const total = 1;\n");
  writeFileSync(join(work, "fixtures.bin"), randomBytes(64 * 1024));
  await git(work, "add", ".");
  await git(work, "commit", "-q", "-m", "Round the totals");
  await git(work, "remote", "add", "origin", "git@github.com:northwind/billing-api.git");

  const seen: Seen[] = [];
  const upstream = fakeGitHub(root, seen);
  const upstreamPort = await listen(upstream);
  const tickets = new PushTickets({ ttlMs: options.ttlMs ?? 60_000 });
  const readTickets = new ReadTickets({ ttlMs: options.ttlMs ?? 60_000 });
  const proxy = await startGitProxy({
    tickets,
    readTickets,
    token: () => "engine-token-for-tests",
    port: 0,
    upstream: `http://127.0.0.1:${upstreamPort}`,
    ...(options.maxPushBytes ? { maxPushBytes: options.maxPushBytes } : {}),
    ...(options.maxReadRequestBytes ? { maxReadRequestBytes: options.maxReadRequestBytes } : {}),
  });
  cleanups.push(async () => {
    proxy.server.close();
    upstream.close();
    rmSync(base, { recursive: true, force: true });
  });
  const bare = join(root, "northwind", "billing-api.git");
  const baseCommit = (await git(work, "rev-parse", "HEAD")).stdout.trim();
  const grant = {
    conversationId: "conv_billing",
    repository: "northwind/billing-api",
    ref: "refs/heads/moss/round-totals",
    commit: baseCommit,
    previous: "0".repeat(40),
  };
  const push = (ticket: string, ref: string, repository = "northwind/billing-api") =>
    git(
      work,
      "-c",
      `remote.origin.pushurl=${proxy.origin}/t/${ticket}/${repository}.git`,
      "-c",
      "credential.helper=",
      "-c",
      "http.followRedirects=false",
      "-c",
      "http.postBuffer=4096",
      "push",
      "--no-verify",
      "--set-upstream",
      "origin",
      `HEAD:${ref}`,
    );
  return { base, tickets, readTickets, proxy, bare, seen, push, work, baseCommit, grant };
}

const grant = {
  commit: "c".repeat(40),
  previous: "0".repeat(40),
  conversationId: "conv_billing",
  repository: "northwind/billing-api",
  ref: "refs/heads/moss/round-totals",
};

describe("push tickets", () => {
  it("allow one advertisement, a couple of probes and one push, then nothing", () => {
    const tickets = new PushTickets();
    const ticket = tickets.mint(grant);
    expect(tickets.use(ticket, "Northwind/Billing-API", "advertise")).toMatchObject({ ref: grant.ref });
    expect(tickets.use(ticket, "northwind/billing-api", "probe")).not.toBeNull();
    expect(tickets.use(ticket, "northwind/billing-api", "push")).not.toBeNull();
    expect(tickets.use(ticket, "northwind/billing-api", "push")).toBeNull();
  });

  it("refuse another repository, a second advertisement and an expired ticket", () => {
    let now = 1_000;
    const tickets = new PushTickets({ ttlMs: 500, now: () => now });
    expect(tickets.use(tickets.mint(grant), "northwind/other", "advertise")).toBeNull();
    const twice = tickets.mint(grant);
    tickets.use(twice, grant.repository, "advertise");
    expect(tickets.use(twice, grant.repository, "advertise")).toBeNull();
    const late = tickets.mint(grant);
    now += 501;
    expect(tickets.use(late, grant.repository, "push")).toBeNull();
  });
});

describe("receive-pack commands", () => {
  const old = "0".repeat(40);
  const next = "a".repeat(40);

  it("reads the ref updates before the pack and ignores shallow lines", () => {
    const body = Buffer.from(
      pkt(`shallow ${"b".repeat(40)}\n`) +
        pkt(`${old} ${next} refs/heads/moss/x\0report-status agent=git/2.45\n`) +
        "0000PACK",
    );
    const head = readReceivePackHead(body);
    expect(head).toEqual({ updates: [{ oldId: old, newId: next, ref: "refs/heads/moss/x" }], end: body.length - 4 });
  });

  it("reads GitHub's report, inside the side band or not", () => {
    const inner = pkt("unpack ok\n") + pkt("ok refs/heads/moss/x\n") + pkt("ng refs/heads/main protected\n") + "0000";
    const banded = readReportStatus(Buffer.from(pkt(`\u0001${inner}`) + pkt("\u0002Resolving deltas\n") + "0000"));
    expect(banded?.unpacked).toBe(true);
    expect([...(banded?.refs ?? [])]).toEqual([
      ["refs/heads/moss/x", true],
      ["refs/heads/main", false],
    ]);
    expect(readReportStatus(Buffer.from(inner))?.refs.get("refs/heads/moss/x")).toBe(true);
    expect(readReportStatus(Buffer.from(pkt("unpack index-pack failed\n") + "0000"))?.unpacked).toBe(false);
  });

  it("waits for more bytes, and refuses anything that is not a command", () => {
    expect(readReceivePackHead(Buffer.from(pkt(`${old} ${next} refs/heads/x`).slice(0, 20)))).toBe("incomplete");
    expect(readReceivePackHead(Buffer.from(pkt("push-cert\0push-cert=1") + "0000"))).toBe("invalid");
    expect(readReceivePackHead(Buffer.from("zzzz"))).toBe("invalid");
    expect(readReceivePackHead(Buffer.from("0000"))).toEqual({ updates: [], end: 4 });
  });
});

describe("git proxy", () => {
  it("lets one approved push through with the engine's token, and only that one", async () => {
    const { tickets, bare, seen, push, grant } = await setup();
    const ticket = tickets.mint(grant);
    const first = await push(ticket, grant.ref);
    expect(first.code).toBe(0);
    expect(tickets.outcome(ticket)).toBe(true);
    expect((await git(bare, "rev-parse", "--verify", "moss/round-totals")).code).toBe(0);

    const again = await push(ticket, grant.ref);
    expect(again.code).not.toBe(0);

    expect(seen.length).toBeGreaterThan(0);
    for (const request of seen) {
      expect(request.authorization).toBe(
        `Basic ${Buffer.from("x-access-token:engine-token-for-tests").toString("base64")}`,
      );
      expect(request.path.startsWith("/northwind/billing-api.git/")).toBe(true);
      expect(request.headers["user-agent"]).toBe("git/polen");
    }
  });

  it("refuses a push of any commit other than the approved one, and a push that is too big", async () => {
    const other = await setup();
    const stale = other.tickets.mint({ ...other.grant, commit: "d".repeat(40) });
    expect((await other.push(stale, other.grant.ref)).code).not.toBe(0);
    expect(other.tickets.outcome(stale)).toBe(false);
    expect((await git(other.bare, "rev-parse", "--verify", "moss/round-totals")).code).not.toBe(0);

    const small = await setup({ maxPushBytes: 4096 });
    const ticket = small.tickets.mint(small.grant);
    expect((await small.push(ticket, small.grant.ref)).code).not.toBe(0);
    expect((await git(small.bare, "rev-parse", "--verify", "moss/round-totals")).code).not.toBe(0);
  });

  it("forwards none of the caller's own credentials or headers", async () => {
    const { tickets, proxy, seen, grant } = await setup();
    const ticket = tickets.mint(grant);
    const response = await fetch(
      `${proxy.origin}/t/${ticket}/northwind/billing-api.git/info/refs?service=git-receive-pack`,
      {
        headers: {
          authorization: `Basic ${Buffer.from("caller:guess").toString("base64")}`,
          "x-forwarded-for": "10.0.0.9",
          cookie: "session=agent",
          "git-protocol": "version=2",
        },
      },
    );
    expect(response.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.authorization).toBe(
      `Basic ${Buffer.from("x-access-token:engine-token-for-tests").toString("base64")}`,
    );
    expect(seen[0]?.headers).not.toHaveProperty("x-forwarded-for");
    expect(seen[0]?.headers).not.toHaveProperty("cookie");
    expect(seen[0]?.headers["git-protocol"]).toBe("version=2");
  });

  it("refuses a push to another branch or another repository, even with a fresh ticket", async () => {
    const { tickets, bare, push, grant } = await setup();
    expect((await push(tickets.mint(grant), "refs/heads/main")).code).not.toBe(0);
    expect((await git(bare, "rev-parse", "--verify", "main")).code).not.toBe(0);
    expect((await push(tickets.mint(grant), grant.ref, "northwind/payroll")).code).not.toBe(0);
  });

  it("answers a process that calls it directly, without git or a valid ticket, with a refusal", async () => {
    const { tickets, proxy, seen, grant } = await setup({ ttlMs: 0 });
    const base = `${proxy.origin}/t/${tickets.mint(grant)}/northwind/billing-api.git`;
    const forged = `${proxy.origin}/t/${randomBytes(32).toString("base64url")}/northwind/billing-api.git`;
    const status = async (url: string, init?: RequestInit) => (await fetch(url, init)).status;

    expect(await status(`${forged}/info/refs?service=git-receive-pack`)).toBe(403);
    expect(await status(`${base}/info/refs?service=git-receive-pack`)).toBe(403);
    expect(await status(`${base}/info/refs?service=git-upload-pack`)).toBe(404);
    expect(await status(`${proxy.origin}/northwind/billing-api.git/info/refs?service=git-receive-pack`)).toBe(404);
    expect(await status(`${proxy.origin}/repos/northwind/billing-api/pulls`, { method: "POST" })).toBe(404);
    expect(
      await status(`${forged}/git-receive-pack`, {
        method: "POST",
        body: pkt(`${"0".repeat(40)} ${"a".repeat(40)} ${grant.ref}\0report-status\n`) + "0000",
      }),
    ).toBe(403);
    expect(seen).toEqual([]);
  });
});

describe("github account", () => {
  it("signs in with the device flow and keeps the token out of the status", async () => {
    const keys = new MemoryKeys();
    const replies = [
      { error: "authorization_pending" },
      { error: "slow_down", interval: 1 },
      { access_token: "device-token-for-ada" },
    ];
    const fake: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/login/device/code")) {
        return Response.json({
          device_code: "device-1",
          user_code: "WDJB-MJHT",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 1,
        });
      }
      if (url.endsWith("/login/oauth/access_token"))
        return Response.json(replies.shift() ?? { error: "expired_token" });
      if (url.endsWith("/user")) return Response.json({ login: "ada-northwind" });
      return new Response(null, { status: 404 });
    };
    const account = new GitHubAccount({ keys, clientId: "Iv1.northwind", fetch: fake, sleep: async () => undefined });
    expect(account.status()).toEqual({ available: true, connected: false, login: null, waiting: false });

    const device = await account.startDevice();
    expect(device).toMatchObject({ userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device" });
    for (let tries = 0; tries < 50 && !account.status().connected; tries += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(account.status()).toEqual({ available: true, connected: true, login: "ada-northwind", waiting: false });
    expect(JSON.stringify(account.status())).not.toContain("device-token-for-ada");
    expect(await account.token()).toBe("device-token-for-ada");

    account.signOut();
    expect(account.status()).toMatchObject({ connected: false, login: null });
    expect(keys.values.size).toBe(0);
  });

  it("tells the engine once the account is linked, even when the listener fails", async () => {
    const keys = new MemoryKeys();
    const fake: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/login/device/code")) {
        return Response.json({
          device_code: "device-4",
          user_code: "WDJB-MJHT",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 1,
        });
      }
      if (url.endsWith("/login/oauth/access_token")) return Response.json({ access_token: "device-token-for-ada" });
      if (url.endsWith("/user")) return Response.json({ login: "ada-northwind" });
      return new Response(null, { status: 404 });
    };
    const seen: Array<string | null> = [];
    const account = new GitHubAccount({
      keys,
      clientId: "Iv1.northwind",
      fetch: fake,
      sleep: async () => undefined,
      onLinked: async () => {
        seen.push(await account.token());
        throw new Error("listener failed");
      },
    });
    await account.startDevice();
    for (let tries = 0; tries < 50 && seen.length === 0; tries += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(seen).toEqual(["device-token-for-ada"]);
    expect(account.status()).toMatchObject({ connected: true, login: "ada-northwind" });
  });

  it("treats a GitHub App token that is about to expire as signed out", async () => {
    const keys = new MemoryKeys();
    const fake: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/login/device/code")) {
        return Response.json({
          device_code: "device-2",
          user_code: "QWER-TYUI",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 1,
        });
      }
      if (url.endsWith("/login/oauth/access_token"))
        return Response.json({ access_token: "expiring-token-for-ada", expires_in: 30 });
      return Response.json({ login: "ada-northwind" });
    };
    const account = new GitHubAccount({ keys, clientId: "Iv23.northwind", fetch: fake, sleep: async () => undefined });
    await account.startDevice();
    for (let tries = 0; tries < 50 && !keys.values.has("github:token"); tries += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(keys.values.has("github:token")).toBe(true);
    expect(await account.token()).toBeNull();
    expect(account.status().connected).toBe(false);
  });

  it("keeps the refresh token from the device flow and renews the token before it expires", async () => {
    const keys = new MemoryKeys();
    const refreshes: URLSearchParams[] = [];
    const fake: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/login/device/code")) {
        return Response.json({
          device_code: "device-3",
          user_code: "ASDF-GHJK",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 1,
        });
      }
      if (url.endsWith("/login/oauth/access_token")) {
        const body = new URLSearchParams(String(init?.body));
        if (body.get("grant_type") !== "refresh_token") {
          return Response.json({
            access_token: "ghu_first_for_ada",
            expires_in: 28_800,
            refresh_token: "ghr_first_for_ada",
            refresh_token_expires_in: 15_897_600,
          });
        }
        refreshes.push(body);
        return Response.json({
          access_token: "ghu_second_for_ada",
          expires_in: 28_800,
          refresh_token: "ghr_second_for_ada",
          refresh_token_expires_in: 15_897_600,
        });
      }
      return Response.json({ login: "ada-northwind" });
    };
    const account = new GitHubAccount({ keys, clientId: "Iv23.northwind", fetch: fake, sleep: async () => undefined });
    await account.startDevice();
    for (let tries = 0; tries < 50 && !keys.values.has("github:refresh"); tries += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(keys.values.get("github:refresh")).toBe("ghr_first_for_ada");
    expect(await account.token()).toBe("ghu_first_for_ada");
    expect(refreshes).toEqual([]);

    keys.set("github:expires", String(Date.now() + 2 * 60_000));
    const [first, second] = await Promise.all([account.token(), account.token()]);
    expect([first, second]).toEqual(["ghu_second_for_ada", "ghu_second_for_ada"]);
    expect(refreshes).toHaveLength(1);
    expect(Object.fromEntries(refreshes[0]!.entries())).toEqual({
      client_id: "Iv23.northwind",
      grant_type: "refresh_token",
      refresh_token: "ghr_first_for_ada",
    });
    expect(keys.values.get("github:refresh")).toBe("ghr_second_for_ada");
    expect(account.status()).toMatchObject({ connected: true, login: "ada-northwind" });
    expect(JSON.stringify(account.status())).not.toContain("ghr_");
  });

  it("counts an expired token with a live refresh token as linked, and renews it on use", async () => {
    const keys = new MemoryKeys();
    keys.set("github:token", "ghu_old_for_bruno");
    keys.set("github:expires", String(Date.now() - 60 * 60_000));
    keys.set("github:refresh", "ghr_live_for_bruno");
    keys.set("github:refresh_expires", String(Date.now() + 90 * 24 * 60 * 60_000));
    keys.set("github:login", "bruno-northwind");
    const fake: typeof fetch = async () =>
      Response.json({ access_token: "ghu_new_for_bruno", expires_in: 28_800, refresh_token: "ghr_next_for_bruno" });
    const account = new GitHubAccount({ keys, clientId: "Iv23.northwind", fetch: fake });
    expect(account.status().connected).toBe(true);
    expect(await account.token()).toBe("ghu_new_for_bruno");
    expect(await freshGitHubToken({ keys, clientId: "Iv23.northwind", fetch: async () => Response.error() })).toBe(
      "ghu_new_for_bruno",
    );
  });

  it("asks to link GitHub again only when GitHub refuses the refresh token", async () => {
    const expired = () => {
      const keys = new MemoryKeys();
      keys.set("github:token", "ghu_old_for_ada");
      keys.set("github:expires", String(Date.now() - 1000));
      keys.set("github:refresh", "ghr_revoked_for_ada");
      keys.set("github:login", "ada-northwind");
      return keys;
    };

    const offline = expired();
    const unreachable: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await freshGitHubToken({ keys: offline, clientId: "Iv23.northwind", fetch: unreachable })).toBeNull();
    expect(offline.values.get("github:refresh")).toBe("ghr_revoked_for_ada");
    expect(gitHubLinked(offline)).toBe(true);

    const revoked = expired();
    const refused: typeof fetch = async () => Response.json({ error: "bad_refresh_token" });
    expect(await freshGitHubToken({ keys: revoked, clientId: "Iv23.northwind", fetch: refused })).toBeNull();
    expect(revoked.values.size).toBe(0);
    expect(gitHubLinked(revoked)).toBe(false);

    const signedOut = expired();
    const slow: typeof fetch = async () => {
      signedOut.values.clear();
      return Response.json({ access_token: "ghu_after_sign_out", expires_in: 28_800, refresh_token: "ghr_after" });
    };
    expect(await freshGitHubToken({ keys: signedOut, clientId: "Iv23.northwind", fetch: slow })).toBeNull();
    expect(signedOut.values.size).toBe(0);

    const old = expired();
    old.set("github:refresh_expires", String(Date.now() - 1000));
    let asked = false;
    const never: typeof fetch = async () => {
      asked = true;
      return Response.json({});
    };
    expect(await freshGitHubToken({ keys: old, clientId: "Iv23.northwind", fetch: never })).toBeNull();
    expect(asked).toBe(false);
    expect(gitHubLinked(old)).toBe(false);
  });

  it("is unavailable without a client id", async () => {
    const account = new GitHubAccount({ keys: new MemoryKeys(), clientId: null });
    expect(account.status().available).toBe(false);
    await expect(account.startDevice()).rejects.toThrow("unavailable");
  });
});

describe("github remotes and checks", () => {
  it("accepts only github.com remotes", () => {
    expect(githubRepository("git@github.com:northwind/billing-api.git")).toBe("northwind/billing-api");
    expect(githubRepository("https://github.com/northwind/billing-api")).toBe("northwind/billing-api");
    expect(githubRepository("ssh://git@github.com/northwind/billing-api.git")).toBe("northwind/billing-api");
    expect(githubRepository("https://evilgithub.com/northwind/billing-api.git")).toBeNull();
    expect(githubRepository("https://github.com.evil.example/northwind/billing-api.git")).toBeNull();
    expect(githubRepository("git@gitlab.com:northwind/billing-api.git")).toBeNull();
    expect(githubRepository("https://github.com/northwind/..")).toBeNull();

    expect(parseGitHubRepository("northwind/billing-api")).toBe("northwind/billing-api");
    expect(parseGitHubRepository("northwind/billing-api.git")).toBe("northwind/billing-api");
    expect(parseGitHubRepository("https://github.com/northwind/billing-api")).toBe("northwind/billing-api");
    expect(parseGitHubRepository("git@github.com:northwind/billing-api.git")).toBe("northwind/billing-api");
    expect(parseGitHubRepository("https://gitlab.com/northwind/billing-api")).toBeNull();
    expect(parseGitHubRepository("northwind/..")).toBeNull();
    expect(parseGitHubRepository("northwind/.")).toBeNull();
    expect(parseGitHubRepository("northwind/a/b")).toBeNull();
    expect(parseGitHubRepository("-northwind/billing-api")).toBeNull();
  });

  it("sums up check runs", () => {
    expect(summarizeCheckRuns([])).toBeNull();
    expect(summarizeCheckRuns([{ status: "completed", conclusion: "success" }])).toBe("passing");
    expect(summarizeCheckRuns([{ status: "in_progress", conclusion: null }])).toBe("running");
    expect(
      summarizeCheckRuns([
        { status: "completed", conclusion: "success" },
        { status: "completed", conclusion: "failure" },
      ]),
    ).toBe("failing");
  });
});

describe("publishing from the cloud", () => {
  function session(work: string, baseCommit: string): CodeSessionRow {
    return {
      conversationId: "conv_billing",
      folderPath: work,
      workPath: work,
      isGit: true,
      worktree: false,
      baseBranch: "main",
      baseCommit,
      branch: "moss/round-totals",
      runsOn: "cloud",
      permissionMode: "ask",
      planFirst: false,
      scratch: false,
      deviceId: null,
      prNumber: null,
      prUrl: null,
      prDraft: null,
      turnStartedAt: null,
      turnFinishedAt: null,
      engine: null,
      createdAt: "2026-11-25T00:00:00.000Z",
      updatedAt: "2026-11-25T00:00:00.000Z",
    };
  }

  async function settled(publisher: GitPublisher, id: string): Promise<GitJob> {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const job = publisher.job(id);
      if (job && (job.stage === "done" || job.stage === "error")) return job;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("job did not finish");
  }

  async function publisherFor(
    signedIn: boolean,
    options: {
      ready?: boolean;
      confirm?: boolean;
      answer?: "allow_once" | "deny";
      whileAsking?: (work: string) => Promise<void>;
    } = {},
  ) {
    const context = await setup();
    await git(context.work, "config", "user.name", "Iara");
    await git(context.work, "config", "user.email", "iara@northwind.example");
    await git(context.work, "switch", "-q", "-c", "moss/round-totals");
    writeFileSync(join(context.work, "totals.ts"), "export const total = 2;\n");
    const asked: ApprovalRequest[] = [];
    const approvals = {
      request: async (request: ApprovalRequest) => {
        asked.push(request);
        await options.whileAsking?.(context.work);
        return options.answer ?? "allow_once";
      },
      onChange: () => () => undefined,
    } as unknown as ApprovalService;
    const keys = new MemoryKeys();
    if (signedIn) keys.set("github:token", "engine-token-for-tests");
    const account = new GitHubAccount({ keys, clientId: "Iv1.northwind" });
    const created: unknown[] = [];
    const api = new GitHubApi({
      token: () => account.token(),
      fetch: async (input, init) => {
        if (String(input).endsWith("/repos/northwind/billing-api/git/ref/heads/moss/round-totals")) {
          const branch = await git(context.bare, "rev-parse", "moss/round-totals");
          const sha = options.confirm === false ? "e".repeat(40) : branch.stdout.trim();
          return branch.code === 0 ? Response.json({ object: { sha } }) : new Response(null, { status: 404 });
        }
        created.push(JSON.parse(String(init?.body)));
        return Response.json({ number: 812, html_url: "https://github.com/northwind/billing-api/pull/812" });
      },
    });
    const opened: unknown[] = [];
    const publisher = new GitPublisher({
      approvals,
      githubCli: () => null,
      cloud: {
        account,
        api,
        tickets: context.tickets,
        proxyOrigin: context.proxy.origin,
        ready: () => options.ready ?? true,
      },
      onPullRequest: async (_id, pr) => {
        opened.push(pr);
      },
    });
    return { ...context, publisher, asked, created, opened };
  }

  it("pushes through the proxy after the card and opens the pull request with the API", async () => {
    const { publisher, asked, created, opened, bare, work, baseCommit } = await publisherFor(true);
    publisher.startPullRequest(session(work, baseCommit), {
      title: "Round the totals",
      body: "Fixes rounding.",
      draft: true,
    });
    const job = await settled(publisher, "conv_billing");
    expect(job.error).toBeNull();
    const approved = (await git(work, "rev-parse", "HEAD")).stdout.trim();
    expect(approved).not.toBe(baseCommit);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.detail).toContain(`Push moss/round-totals at ${approved.slice(0, 7)} to northwind/billing-api`);
    expect((await git(bare, "rev-parse", "moss/round-totals")).stdout.trim()).toBe(approved);
    expect(created).toEqual([
      { title: "Round the totals", body: "Fixes rounding.", head: "moss/round-totals", base: "main", draft: true },
    ]);
    expect(opened).toEqual([{ number: 812, url: "https://github.com/northwind/billing-api/pull/812", draft: true }]);
    expect((await git(work, "config", "--get", "remote.origin.pushurl")).code).not.toBe(0);
  });

  it("asks to connect GitHub, and refuses remotes outside github.com, before showing a card", async () => {
    const signedOut = await publisherFor(false);
    signedOut.publisher.startPullRequest(session(signedOut.work, signedOut.baseCommit), {
      title: "Round the totals",
      body: "",
      draft: true,
    });
    expect((await settled(signedOut.publisher, "conv_billing")).error).toBe("github_signed_out");
    expect(signedOut.asked).toEqual([]);

    const elsewhere = await publisherFor(true);
    await git(elsewhere.work, "remote", "set-url", "origin", "git@gitlab.com:northwind/billing-api.git");
    elsewhere.publisher.startPullRequest(session(elsewhere.work, elsewhere.baseCommit), {
      title: "Round the totals",
      body: "",
      draft: true,
    });
    expect((await settled(elsewhere.publisher, "conv_billing")).error).toBe("remote_not_github");
    expect(elsewhere.asked).toEqual([]);

    const closed = await publisherFor(true, { ready: false });
    closed.publisher.startPullRequest(session(closed.work, closed.baseCommit), {
      title: "Round the totals",
      body: "",
      draft: true,
    });
    expect((await settled(closed.publisher, "conv_billing")).error).toBe("push_unavailable");
    expect(closed.asked).toEqual([]);
  });

  it("takes the commit back when the person denies, and sends nothing", async () => {
    const { publisher, bare, work, baseCommit } = await publisherFor(true, { answer: "deny" });
    publisher.startPullRequest(session(work, baseCommit), { title: "Round the totals", body: "", draft: true });
    expect((await settled(publisher, "conv_billing")).error).toBe("denied");
    expect((await git(work, "rev-parse", "HEAD")).stdout.trim()).toBe(baseCommit);
    expect((await git(work, "status", "--porcelain")).stdout).toContain("totals.ts");
    expect((await git(bare, "rev-parse", "--verify", "moss/round-totals")).code).not.toBe(0);
  });

  it("sends nothing when the branch moves while the card is open", async () => {
    const { publisher, bare, work, baseCommit } = await publisherFor(true, {
      whileAsking: async (folder) => {
        writeFileSync(join(folder, "late.ts"), "export const late = true;\n");
        await git(folder, "add", "late.ts");
        await git(folder, "commit", "-q", "-m", "Late change");
      },
    });
    publisher.startPullRequest(session(work, baseCommit), { title: "Round the totals", body: "", draft: true });
    expect((await settled(publisher, "conv_billing")).error).toBe("head_moved");
    expect((await git(bare, "rev-parse", "--verify", "moss/round-totals")).code).not.toBe(0);
  });

  it("refuses to replace commits someone else put on the branch, and moves it forward otherwise", async () => {
    const diverged = await publisherFor(true);
    await git(diverged.work, "switch", "-q", "-c", "elsewhere", diverged.baseCommit);
    writeFileSync(join(diverged.work, "other.ts"), "export const other = 1;\n");
    await git(diverged.work, "add", "other.ts");
    await git(diverged.work, "commit", "-q", "-m", "Someone else");
    await git(diverged.work, "push", "-q", diverged.bare, "HEAD:refs/heads/moss/round-totals");
    await git(diverged.work, "switch", "-q", "moss/round-totals");
    diverged.publisher.startPullRequest(session(diverged.work, diverged.baseCommit), {
      title: "Round the totals",
      body: "",
      draft: true,
    });
    expect((await settled(diverged.publisher, "conv_billing")).error).toBe("branch_diverged");
    expect(diverged.asked).toEqual([]);

    const forward = await publisherFor(true);
    await git(forward.work, "push", "-q", forward.bare, `${forward.baseCommit}:refs/heads/moss/round-totals`);
    forward.publisher.startPullRequest(session(forward.work, forward.baseCommit), {
      title: "Round the totals",
      body: "",
      draft: true,
    });
    expect((await settled(forward.publisher, "conv_billing")).error).toBeNull();
    const approved = (await git(forward.work, "rev-parse", "HEAD")).stdout.trim();
    expect((await git(forward.bare, "rev-parse", "moss/round-totals")).stdout.trim()).toBe(approved);
  });

  function agentRun(publisher: GitPublisher, row: CodeSessionRow) {
    const handlers = gitTools({ session: async () => row, publisher });
    return async (name: string, input: unknown) => {
      const tool = handlers.find((handler) => handler.definition.name === name);
      if (!tool) throw new Error(name);
      return tool.run(input, { conversationId: "conv_billing", signal: new AbortController().signal });
    };
  }

  it("lets the agent commit without a card, push after a push card and open the pull request after another", async () => {
    const { publisher, asked, created, opened, bare, work, baseCommit } = await publisherFor(true);
    const run = agentRun(publisher, session(work, baseCommit));
    expect((await run("git_commit", { message: "Round the totals" })).isError).toBe(false);
    expect(asked).toEqual([]);
    const approved = (await git(work, "rev-parse", "HEAD")).stdout.trim();
    expect(approved).not.toBe(baseCommit);
    expect(await run("git_push", {})).toEqual({
      output: `Pushed moss/round-totals at ${approved.slice(0, 7)}.`,
      isError: false,
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "publish", message: { key: "code.approval.push" } });
    expect(asked[0]?.detail).toBe(`Push moss/round-totals at ${approved.slice(0, 7)} to northwind/billing-api`);
    expect((await git(bare, "rev-parse", "moss/round-totals")).stdout.trim()).toBe(approved);
    expect(await run("open_pull_request", { title: "Round the totals", body: "Fixes rounding." })).toEqual({
      output: "Opened pull request #812: https://github.com/northwind/billing-api/pull/812",
      isError: false,
    });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toMatchObject({ kind: "publish", message: { key: "code.approval.pullRequest" } });
    expect(created).toEqual([
      { title: "Round the totals", body: "Fixes rounding.", head: "moss/round-totals", base: "main", draft: false },
    ]);
    expect(opened).toEqual([{ number: 812, url: "https://github.com/northwind/billing-api/pull/812", draft: false }]);
  });

  it("tells the agent in one line that GitHub is not connected, before any card", async () => {
    const { publisher, asked, bare, work, baseCommit } = await publisherFor(false);
    const run = agentRun(publisher, session(work, baseCommit));
    await run("git_commit", { message: "Round the totals" });
    for (const name of ["git_push", "open_pull_request"]) {
      const result = await run(name, { title: "Round the totals" });
      expect(result.isError).toBe(true);
      expect(result.output).toContain("GitHub is not connected");
      expect(result.output).toContain("Connect GitHub button");
      expect(result.output).toContain("Do not explain any policy");
    }
    expect(asked).toEqual([]);
    expect((await git(bare, "rev-parse", "--verify", "moss/round-totals")).code).not.toBe(0);
  });

  it("never lets the agent replace commits that are already on the branch on GitHub", async () => {
    const { publisher, asked, bare, work, baseCommit } = await publisherFor(true);
    await git(work, "switch", "-q", "-c", "elsewhere", baseCommit);
    writeFileSync(join(work, "other.ts"), "export const other = 1;\n");
    await git(work, "add", "other.ts");
    await git(work, "commit", "-q", "-m", "Someone else");
    await git(work, "push", "-q", bare, "HEAD:refs/heads/moss/round-totals");
    const theirs = (await git(work, "rev-parse", "HEAD")).stdout.trim();
    await git(work, "switch", "-q", "moss/round-totals");
    const run = agentRun(publisher, session(work, baseCommit));
    await run("git_commit", { message: "Round the totals" });
    const result = await run("git_push", {});
    expect(result.isError).toBe(true);
    expect(result.output).toContain(`${brand.name} never force-pushes`);
    expect(asked).toEqual([]);
    expect((await git(bare, "rev-parse", "moss/round-totals")).stdout.trim()).toBe(theirs);
  });

  it("does not open a pull request when GitHub does not show the approved commit on the branch", async () => {
    const { publisher, created, work, baseCommit } = await publisherFor(true, { confirm: false });
    publisher.startPullRequest(session(work, baseCommit), { title: "Round the totals", body: "", draft: true });
    expect((await settled(publisher, "conv_billing")).error).toBe("push_failed");
    expect(created).toEqual([]);
  });
});

describe("read tickets", () => {
  const readGrant = { conversationId: "conv_billing", repository: "northwind/billing-api" };

  it("allow bounded advertise and upload calls for one repository, then stop", () => {
    const tickets = new ReadTickets({ maxAdvertises: 2, maxUploads: 2 });
    const ticket = tickets.mint(readGrant);
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tickets.use(ticket, "Northwind/Billing-API", "advertise")).toEqual(readGrant);
    expect(tickets.use(ticket, "northwind/billing-api", "advertise")).toEqual(readGrant);
    expect(tickets.use(ticket, "northwind/billing-api", "advertise")).toBeNull();

    const upload = tickets.mint(readGrant);
    expect(tickets.use(upload, "northwind/billing-api", "upload")).toEqual(readGrant);
    expect(tickets.use(upload, "northwind/billing-api", "upload")).toEqual(readGrant);
    expect(tickets.use(upload, "northwind/billing-api", "upload")).toBeNull();
  });

  it("refuse another repository, a burned ticket and an expired ticket", () => {
    let now = 1_000;
    const tickets = new ReadTickets({ ttlMs: 500, now: () => now });
    const wrongRepo = tickets.mint(readGrant);
    expect(tickets.use(wrongRepo, "northwind/payroll", "advertise")).toBeNull();
    expect(tickets.use(wrongRepo, "northwind/billing-api", "advertise")).toBeNull();

    const burned = tickets.mint(readGrant);
    tickets.burn(burned);
    expect(tickets.use(burned, "northwind/billing-api", "advertise")).toBeNull();

    const late = tickets.mint(readGrant);
    now += 501;
    expect(tickets.use(late, "northwind/billing-api", "upload")).toBeNull();
  });
});

describe("git proxy read route", () => {
  it("clones and fetches through /r/ with the engine's token and keeps origin clean", async () => {
    const { base, readTickets, proxy, bare, seen, work, baseCommit } = await setup();
    await git(work, "push", "-q", bare, "main:refs/heads/main");
    await git(bare, "symbolic-ref", "HEAD", "refs/heads/main");

    const cloneTicket = readTickets.mint({ conversationId: "conv_billing", repository: "northwind/billing-api" });
    const cloned = join(base, "cloned-via-proxy");
    const clonedResult = await git(
      base,
      "-c",
      "credential.helper=",
      "-c",
      "http.followRedirects=false",
      "-c",
      `url.${proxy.origin}/r/${cloneTicket}/northwind/billing-api.git.insteadOf=https://github.com/northwind/billing-api.git`,
      "clone",
      "--",
      "https://github.com/northwind/billing-api.git",
      cloned,
    );
    expect(clonedResult.code).toBe(0);
    readTickets.burn(cloneTicket);
    expect((await git(cloned, "rev-parse", "HEAD")).stdout.trim()).toBe(baseCommit);
    expect((await git(cloned, "remote", "get-url", "origin")).stdout.trim()).toBe(
      "https://github.com/northwind/billing-api.git",
    );
    expect(readFileSync(join(cloned, ".git", "config"), "utf8")).not.toContain(cloneTicket);

    expect(seen.length).toBeGreaterThan(0);
    for (const request of seen) {
      expect(request.authorization).toBe(
        `Basic ${Buffer.from("x-access-token:engine-token-for-tests").toString("base64")}`,
      );
      expect(request.path.startsWith("/northwind/billing-api.git/")).toBe(true);
      expect(request.headers["user-agent"]).toBe("git/polen");
    }

    const afterBurn = await fetch(
      `${proxy.origin}/r/${cloneTicket}/northwind/billing-api.git/info/refs?service=git-upload-pack`,
    );
    expect(afterBurn.status).toBe(403);
  });

  it("refuses writes, wrong repo, bad headers, oversized payloads and redirects on /r/", async () => {
    const { readTickets, proxy, seen } = await setup({ maxReadRequestBytes: 64 });
    const mint = () => readTickets.mint({ conversationId: "conv_billing", repository: "northwind/billing-api" });
    const status = async (url: string, init?: RequestInit) => (await fetch(url, init)).status;

    const forged = `${proxy.origin}/r/${randomBytes(32).toString("base64url")}/northwind/billing-api.git`;
    expect(await status(`${forged}/info/refs?service=git-upload-pack`)).toBe(403);
    expect(await status(`${forged}/git-upload-pack`, { method: "POST", body: "0000" })).toBe(403);

    const valid = `${proxy.origin}/r/${mint()}/northwind/billing-api.git`;
    expect(await status(`${valid}/info/refs?service=git-receive-pack`)).toBe(404);
    expect(await status(`${valid}/git-receive-pack`, { method: "POST", body: "0000" })).toBe(404);

    expect(await status(`${proxy.origin}/r/${mint()}/northwind/payroll.git/info/refs?service=git-upload-pack`)).toBe(
      403,
    );

    const badType = mint();
    expect(
      await status(`${proxy.origin}/r/${badType}/northwind/billing-api.git/git-upload-pack`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    ).toBe(415);
    expect(readTickets.use(badType, "northwind/billing-api", "advertise")).toBeNull();

    const badEncoding = mint();
    expect(
      await status(`${proxy.origin}/r/${badEncoding}/northwind/billing-api.git/git-upload-pack`, {
        method: "POST",
        headers: { "content-type": "application/x-git-upload-pack-request", "content-encoding": "br" },
        body: "0000",
      }),
    ).toBe(415);
    expect(readTickets.use(badEncoding, "northwind/billing-api", "advertise")).toBeNull();

    const tooBig = mint();
    expect(
      await status(`${proxy.origin}/r/${tooBig}/northwind/billing-api.git/git-upload-pack`, {
        method: "POST",
        headers: { "content-type": "application/x-git-upload-pack-request" },
        body: "a".repeat(128),
      }),
    ).toBe(413);

    expect(seen).toEqual([]);

    const gzipTicket = mint();
    const gzipReply = await fetch(`${proxy.origin}/r/${gzipTicket}/northwind/billing-api.git/git-upload-pack`, {
      method: "POST",
      headers: {
        "content-type": "application/x-git-upload-pack-request",
        "content-encoding": "gzip",
        authorization: `Basic ${Buffer.from("caller:guess").toString("base64")}`,
        cookie: "session=agent",
      },
      body: gzipSync(Buffer.from("0000")),
    });
    expect(gzipReply.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers["content-encoding"]).toBe("gzip");
    expect(seen[0]?.headers).not.toHaveProperty("cookie");
    expect(seen[0]?.authorization).toBe(
      `Basic ${Buffer.from("x-access-token:engine-token-for-tests").toString("base64")}`,
    );

    const redirecting = createServer((_req, res) => {
      res.writeHead(302, { location: "https://other.example/steal" });
      res.end();
    });
    const redirectPort = await listen(redirecting);
    const redirectTickets = new ReadTickets();
    const redirectProxy = await startGitProxy({
      tickets: new PushTickets(),
      readTickets: redirectTickets,
      token: () => "engine-token-for-tests",
      port: 0,
      upstream: `http://127.0.0.1:${redirectPort}`,
    });
    cleanups.push(async () => {
      redirectProxy.server.close();
      redirecting.close();
    });
    const redirectTicket = redirectTickets.mint({
      conversationId: "conv_billing",
      repository: "northwind/billing-api",
    });
    expect(
      await status(
        `${redirectProxy.origin}/r/${redirectTicket}/northwind/billing-api.git/info/refs?service=git-upload-pack`,
      ),
    ).toBe(502);

    const pushOnlyProxy = await startGitProxy({
      tickets: new PushTickets(),
      token: () => "engine-token-for-tests",
      port: 0,
      upstream: `http://127.0.0.1:${redirectPort}`,
    });
    cleanups.push(async () => {
      pushOnlyProxy.server.close();
    });
    expect(
      await status(
        `${pushOnlyProxy.origin}/r/${redirectTicket}/northwind/billing-api.git/info/refs?service=git-upload-pack`,
      ),
    ).toBe(404);
  });
});

describe("reading from the cloud with git_clone and git_fetch", () => {
  function folderSession(folder: string): CodeSessionRow {
    return {
      conversationId: "conv_sync",
      folderPath: folder,
      workPath: folder,
      isGit: false,
      worktree: false,
      baseBranch: null,
      baseCommit: null,
      branch: null,
      runsOn: "cloud",
      permissionMode: "ask",
      planFirst: false,
      scratch: false,
      deviceId: null,
      prNumber: null,
      prUrl: null,
      prDraft: null,
      turnStartedAt: null,
      turnFinishedAt: null,
      engine: null,
      createdAt: "2026-11-25T00:00:00.000Z",
      updatedAt: "2026-11-25T00:00:00.000Z",
    };
  }

  async function readerFor(
    signedIn: boolean,
    options: {
      ready?: boolean;
      answer?: "allow_once" | "deny";
      whileAsking?: (workspace: string) => Promise<void>;
    } = {},
  ) {
    const context = await setup();
    await git(context.work, "push", "-q", context.bare, "main:refs/heads/main");
    await git(context.bare, "symbolic-ref", "HEAD", "refs/heads/main");

    const workspaceDir = join(context.base, "workspace");
    mkdirSync(workspaceDir, { recursive: true });

    const asked: ApprovalRequest[] = [];
    const approvals = {
      request: async (request: ApprovalRequest) => {
        asked.push(request);
        await options.whileAsking?.(workspaceDir);
        return options.answer ?? "allow_once";
      },
      onChange: () => () => undefined,
    } as unknown as ApprovalService;

    const keys = new MemoryKeys();
    if (signedIn) keys.set("github:token", "engine-token-for-tests");
    const account = new GitHubAccount({ keys, clientId: "Iv1.northwind" });
    const reader = new GitReader({
      approvals,
      cloud: {
        account,
        tickets: context.readTickets,
        proxyOrigin: context.proxy.origin,
        ready: () => options.ready ?? true,
      },
    });
    const row = folderSession(workspaceDir);
    const handlers = gitReadTools({ session: async () => row, reader });
    const run = async (name: string, input: unknown) => {
      const tool = handlers.find((handler) => handler.definition.name === name);
      if (!tool) throw new Error(name);
      return tool.run(input, { conversationId: "conv_sync", signal: new AbortController().signal });
    };
    return { ...context, workspaceDir, reader, asked, run };
  }

  it("clones into a non-git session subfolder and fetches new commits through the proxy", async () => {
    const { workspaceDir, bare, work, baseCommit, asked, run } = await readerFor(true);

    const cloned = await run("git_clone", { repository: "northwind/billing-api", directory: "repos/billing" });
    expect(cloned).toEqual({
      output: "Cloned northwind/billing-api into repos/billing (branch main).",
      isError: false,
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      kind: "network",
      message: { key: "code.approval.gitClone", params: { repository: "northwind/billing-api" } },
      scopeKey: "github_read:northwind/billing-api",
      label: "northwind/billing-api",
    });

    const repoDir = join(workspaceDir, "repos", "billing");
    expect((await git(repoDir, "rev-parse", "HEAD")).stdout.trim()).toBe(baseCommit);
    expect((await git(repoDir, "remote", "get-url", "origin")).stdout.trim()).toBe(
      "https://github.com/northwind/billing-api.git",
    );
    expect(readFileSync(join(repoDir, ".git", "config"), "utf8")).not.toContain("127.0.0.1");

    await git(repoDir, "remote", "set-url", "origin", "git@github.com:northwind/billing-api.git");
    await git(work, "switch", "-q", "-c", "feature/drop-me");
    await git(work, "push", "-q", bare, "feature/drop-me:refs/heads/feature/drop-me");
    await git(work, "switch", "-q", "main");
    writeFileSync(join(work, "totals.ts"), "export const total = 2;\n");
    await git(work, "add", "totals.ts");
    await git(work, "commit", "-q", "-m", "Update total");
    await git(work, "push", "-q", bare, "main:refs/heads/main");
    const nextCommit = (await git(work, "rev-parse", "HEAD")).stdout.trim();

    const fetched = await run("git_fetch", { directory: "repos/billing", prune: true });
    expect(fetched).toEqual({
      output: "Fetched origin (northwind/billing-api) in repos/billing.",
      isError: false,
    });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toMatchObject({
      kind: "network",
      message: { key: "code.approval.gitFetch", params: { repository: "northwind/billing-api" } },
      scopeKey: "github_read:northwind/billing-api",
      label: "northwind/billing-api",
    });
    expect((await git(repoDir, "rev-parse", "origin/main")).stdout.trim()).toBe(nextCommit);
    expect((await git(repoDir, "rev-parse", "--verify", "origin/feature/drop-me")).code).toBe(0);
    expect((await git(repoDir, "remote", "get-url", "origin")).stdout.trim()).toBe(
      "git@github.com:northwind/billing-api.git",
    );

    await git(work, "push", "-q", bare, ":refs/heads/feature/drop-me");
    writeFileSync(join(work, "totals.ts"), "export const total = 3;\n");
    await git(work, "add", "totals.ts");
    await git(work, "commit", "-q", "-m", "Third total");
    await git(work, "push", "-q", bare, "main:refs/heads/main");
    const thirdCommit = (await git(work, "rev-parse", "HEAD")).stdout.trim();

    expect((await run("git_fetch", { directory: "repos/billing", ref: "main" })).isError).toBe(false);
    expect((await git(repoDir, "rev-parse", "origin/main")).stdout.trim()).toBe(thirdCommit);

    expect((await run("git_fetch", { directory: "repos/billing", prune: true })).isError).toBe(false);
    expect((await git(repoDir, "rev-parse", "--verify", "origin/feature/drop-me")).code).not.toBe(0);

    await git(repoDir, "config", "url.http://127.0.0.1:1/hijack/.insteadOf", "http://127.0.0.1");
    expect((await run("git_fetch", { directory: "repos/billing", ref: "main" })).isError).toBe(false);
  });

  it("refuses signed-out GitHub, unavailable proxy, non-GitHub remotes and escapes before any card", async () => {
    const signedOut = await readerFor(false);
    const cloneOut = await signedOut.run("git_clone", { repository: "northwind/billing-api" });
    expect(cloneOut.isError).toBe(true);
    expect(cloneOut.output).toContain("GitHub is not connected");
    expect(cloneOut.output).toContain("Connect GitHub button");
    expect(signedOut.asked).toEqual([]);

    const unavailable = await readerFor(true, { ready: false });
    expect((await unavailable.run("git_clone", { repository: "northwind/billing-api" })).isError).toBe(true);
    expect(unavailable.asked).toEqual([]);

    const ctx = await readerFor(true);
    expect((await ctx.run("git_clone", { repository: "northwind/billing-api", directory: "../escape" })).isError).toBe(
      true,
    );
    expect((await ctx.run("git_clone", { repository: "northwind/billing-api", directory: ".git" })).isError).toBe(true);
    expect((await ctx.run("git_clone", { repository: "https://gitlab.com/northwind/billing-api" })).isError).toBe(true);
    expect(
      (await ctx.run("git_clone", { repository: "northwind/billing-api", branch: "--upload-pack=evil" })).isError,
    ).toBe(true);

    const nonGitHub = join(ctx.workspaceDir, "other");
    mkdirSync(nonGitHub);
    await git(nonGitHub, "init", "-q", "-b", "main");
    await git(nonGitHub, "remote", "add", "origin", "git@gitlab.com:northwind/billing-api.git");
    const fetchNonGitHub = await ctx.run("git_fetch", { directory: "other" });
    expect(fetchNonGitHub.isError).toBe(true);
    expect(fetchNonGitHub.output).toContain("not on github.com");

    const outerNested = join(ctx.work, "nested-sub");
    mkdirSync(outerNested);
    const nestedRow = folderSession(outerNested);
    const nestedHandlers = gitReadTools({ session: async () => nestedRow, reader: ctx.reader });
    const nestedFetch = nestedHandlers.find((h) => h.definition.name === "git_fetch")!;
    const escapedParent = await nestedFetch.run(
      {},
      { conversationId: "conv_sync", signal: new AbortController().signal },
    );
    expect(escapedParent.isError).toBe(true);
    expect(escapedParent.output).toContain("not a git repository inside this session folder");

    expect(ctx.asked).toEqual([]);
  });

  it("sends nothing when denied or when the remote changes while the card is open, and redacts errors", async () => {
    const denied = await readerFor(true, { answer: "deny" });
    const deniedResult = await denied.run("git_clone", { repository: "northwind/billing-api" });
    expect(deniedResult.isError).toBe(true);
    expect(deniedResult.output).toContain("The person denied this");
    expect(denied.seen).toEqual([]);

    const changed = await readerFor(true, {
      whileAsking: async (workspace) => {
        await git(join(workspace, "repo"), "remote", "set-url", "origin", "https://github.com/northwind/payroll.git");
      },
    });
    const repo = join(changed.workspaceDir, "repo");
    mkdirSync(repo);
    await git(repo, "init", "-q", "-b", "main");
    await git(repo, "remote", "add", "origin", "https://github.com/northwind/billing-api.git");
    const changedResult = await changed.run("git_fetch", { directory: "repo" });
    expect(changedResult.isError).toBe(true);
    expect(changedResult.output).toContain("remote changed");
    expect(changed.seen).toEqual([]);

    const missing = await readerFor(true);
    const missingResult = await missing.run("git_clone", { repository: "northwind/does-not-exist" });
    expect(missingResult.isError).toBe(true);
    expect(missingResult.output).not.toContain(missing.proxy.origin);
    expect(missingResult.output).not.toMatch(/\/r\/[A-Za-z0-9_-]{43}\//);
  });
});

describe("pushing a cloned repository with git_push and open_pull_request", () => {
  function folderSession(folder: string): CodeSessionRow {
    return {
      conversationId: "conv_sync",
      folderPath: folder,
      workPath: folder,
      isGit: false,
      worktree: false,
      baseBranch: null,
      baseCommit: null,
      branch: null,
      runsOn: "cloud",
      permissionMode: "ask",
      planFirst: false,
      scratch: false,
      deviceId: null,
      prNumber: null,
      prUrl: null,
      prDraft: null,
      turnStartedAt: null,
      turnFinishedAt: null,
      engine: null,
      createdAt: "2026-11-25T00:00:00.000Z",
      updatedAt: "2026-11-25T00:00:00.000Z",
    };
  }

  async function agentFor(options: { answer?: "allow_once" | "deny" } = {}) {
    const context = await setup();
    await git(context.work, "push", "-q", context.bare, "main:refs/heads/main");
    await git(context.bare, "symbolic-ref", "HEAD", "refs/heads/main");
    const workspaceDir = join(context.base, "workspace");
    mkdirSync(workspaceDir, { recursive: true });

    const asked: ApprovalRequest[] = [];
    let answer: "allow_once" | "deny" = "allow_once";
    const approvals = {
      request: async (request: ApprovalRequest) => {
        asked.push(request);
        return answer;
      },
      onChange: () => () => undefined,
    } as unknown as ApprovalService;
    const keys = new MemoryKeys();
    keys.set("github:token", "engine-token-for-tests");
    const account = new GitHubAccount({ keys, clientId: "Iv1.northwind" });
    const created: unknown[] = [];
    const listed: string[] = [];
    const api = new GitHubApi({
      token: () => account.token(),
      fetch: async (input, init) => {
        const marker = "/repos/northwind/billing-api/git/ref/heads/";
        const url = String(input);
        if (url.includes(marker)) {
          const branch = await git(context.bare, "rev-parse", url.slice(url.indexOf(marker) + marker.length));
          return branch.code === 0
            ? Response.json({ object: { sha: branch.stdout.trim() } })
            : new Response(null, { status: 404 });
        }
        if ((init?.method ?? "GET") === "GET" && url.includes("/repos/northwind/billing-api/pulls?")) {
          const query = new URL(url).searchParams;
          listed.push(`${query.get("head")} -> ${query.get("base")}`);
          const openInto = created.map((body) => (body as { base: string }).base);
          return Response.json(
            openInto.includes(query.get("base") ?? "")
              ? [{ number: 9, html_url: "https://github.com/northwind/billing-api/pull/9" }]
              : [],
          );
        }
        created.push(JSON.parse(String(init?.body)));
        return Response.json({ number: 9, html_url: "https://github.com/northwind/billing-api/pull/9" });
      },
    });
    const opened: unknown[] = [];
    const publisher = new GitPublisher({
      approvals,
      githubCli: () => null,
      cloud: {
        account,
        api,
        tickets: context.tickets,
        proxyOrigin: context.proxy.origin,
        ready: () => true,
      },
      onPullRequest: async (_id, pr) => {
        opened.push(pr);
      },
    });
    const reader = new GitReader({
      approvals,
      cloud: {
        account,
        tickets: context.readTickets,
        proxyOrigin: context.proxy.origin,
        ready: () => true,
      },
    });
    const row = folderSession(workspaceDir);
    const handlers = [
      ...gitReadTools({ session: async () => row, reader }),
      ...gitTools({ session: async () => row, publisher, repositories: reader }),
    ];
    const run = async (name: string, input: unknown) => {
      const tool = handlers.find((handler) => handler.definition.name === name);
      if (!tool) throw new Error(name);
      return tool.run(input, { conversationId: "conv_sync", signal: new AbortController().signal });
    };
    await run("git_clone", { repository: "northwind/billing-api", directory: "hive" });
    asked.length = 0;
    const repoDir = join(workspaceDir, "hive");
    await git(repoDir, "config", "user.name", "Iara");
    await git(repoDir, "config", "user.email", "iara@northwind.example");
    await git(repoDir, "switch", "-q", "-c", "sync/2026-12-14");
    writeFileSync(join(repoDir, "totals.ts"), "export const total = 2;\n");
    await git(repoDir, "add", "totals.ts");
    await git(repoDir, "commit", "-q", "-m", "Sync totals");
    answer = options.answer ?? "allow_once";
    return { ...context, workspaceDir, repoDir, asked, created, listed, opened, run };
  }

  it("pushes a branch of a clone from a session that is not a git repository, without leaking the ticket", async () => {
    const { repoDir, bare, asked, run } = await agentFor();
    const head = (await git(repoDir, "rev-parse", "HEAD")).stdout.trim();
    const pushed = await run("git_push", { directory: "hive", branch: "sync/2026-12-14" });
    expect(pushed).toEqual({
      output: `Pushed sync/2026-12-14 of hive at ${head.slice(0, 7)}.`,
      isError: false,
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "publish", message: { key: "code.approval.push" }, label: "hive" });
    expect(asked[0]?.detail).toBe(`Push sync/2026-12-14 at ${head.slice(0, 7)} to northwind/billing-api`);
    expect((await git(bare, "rev-parse", "sync/2026-12-14")).stdout.trim()).toBe(head);
    expect((await git(bare, "rev-parse", "main")).stdout.trim()).not.toBe(head);
    const config = readFileSync(join(repoDir, ".git", "config"), "utf8");
    expect(config).not.toContain("127.0.0.1");
    expect((await git(repoDir, "remote", "get-url", "origin")).stdout.trim()).toBe(
      "https://github.com/northwind/billing-api.git",
    );
  });

  it("opens the pull request into the default branch after its own card", async () => {
    const { repoDir, asked, created, opened, run } = await agentFor();
    writeFileSync(join(repoDir, "extra.ts"), "export const extra = 1;\n");
    const result = await run("open_pull_request", { directory: "hive", title: "Sync totals", body: "Why and how." });
    expect(result).toEqual({
      output:
        "Pull request #9 is open: https://github.com/northwind/billing-api/pull/9. Push new commits with git_push and this directory, and they show up there.",
      isError: false,
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "publish", message: { key: "code.approval.pullRequest" } });
    expect(asked[0]?.detail).toContain("sync/2026-12-14");
    expect(asked[0]?.detail).toContain("northwind/billing-api");
    expect(asked[0]?.detail).toContain("pull request into main");
    expect(created).toEqual([
      { title: "Sync totals", body: "Why and how.", head: "sync/2026-12-14", base: "main", draft: false },
    ]);
    expect(opened).toEqual([{ number: 9, url: "https://github.com/northwind/billing-api/pull/9", draft: false }]);
    expect((await git(repoDir, "status", "--porcelain")).stdout).toBe("");
  });

  it("gives back the pull request already open for the branch instead of opening another", async () => {
    const { repoDir, bare, asked, created, listed, opened, run } = await agentFor();
    await run("open_pull_request", { directory: "hive", title: "Sync totals" });
    asked.length = 0;

    const again = await run("open_pull_request", { directory: "hive", title: "Sync totals" });
    expect(again.output).toContain("Pull request #9 is open: https://github.com/northwind/billing-api/pull/9");
    expect(asked).toHaveLength(0);

    writeFileSync(join(repoDir, "more.ts"), "export const more = 1;\n");
    const head = await run("open_pull_request", { directory: "hive", title: "More totals" });
    expect(head.output).toContain("Pull request #9 is open");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "publish", message: { key: "code.approval.push" } });
    expect((await git(bare, "rev-parse", "sync/2026-12-14")).stdout.trim()).toBe(
      (await git(repoDir, "rev-parse", "HEAD")).stdout.trim(),
    );
    expect(created).toHaveLength(1);
    expect(opened).toHaveLength(1);
    expect(listed).toContain("northwind:sync/2026-12-14 -> main");

    await git(bare, "branch", "release", "main");
    await run("git_fetch", { directory: "hive" });
    asked.length = 0;
    await run("open_pull_request", { directory: "hive", title: "Totals for the release", base: "release" });
    expect(asked[0]).toMatchObject({ kind: "publish", message: { key: "code.approval.pullRequest" } });
    expect(created).toHaveLength(2);
    expect(created[1]).toMatchObject({ head: "sync/2026-12-14", base: "release" });
  });

  it("refuses the default branch, main, master, another branch, escapes and non-repositories before any card", async () => {
    const { repoDir, workspaceDir, bare, asked, run } = await agentFor();
    const mainHead = (await git(bare, "rev-parse", "main")).stdout.trim();

    await git(repoDir, "switch", "-q", "main");
    const onDefault = await run("git_push", { directory: "hive" });
    expect(onDefault.isError).toBe(true);
    expect(onDefault.output).toContain("never pushes to the repository's default branch");
    expect((await run("open_pull_request", { directory: "hive", title: "Sync totals" })).isError).toBe(true);

    await git(repoDir, "switch", "-q", "-c", "master");
    const onMaster = await run("git_push", { directory: "hive" });
    expect(onMaster.isError).toBe(true);
    expect(onMaster.output).toContain("never pushes to the repository's default branch");

    await git(repoDir, "switch", "-q", "sync/2026-12-14");
    const wrongBranch = await run("git_push", { directory: "hive", branch: "other" });
    expect(wrongBranch.isError).toBe(true);
    expect(wrongBranch.output).toContain("The repository is on sync/2026-12-14, not other.");

    const escaped = await run("git_push", { directory: "../hive" });
    expect(escaped.isError).toBe(true);
    expect(escaped.output).toContain("Stay inside the session folder");
    const plain = join(workspaceDir, "plain");
    mkdirSync(plain);
    const notGit = await run("git_push", { directory: "plain" });
    expect(notGit.isError).toBe(true);
    expect(notGit.output).toContain("not a git repository");
    expect((await run("git_push", { directory: "hive", branch: "--force" })).isError).toBe(true);

    await git(repoDir, "remote", "set-url", "origin", "git@gitlab.com:northwind/billing-api.git");
    const elsewhere = await run("git_push", { directory: "hive" });
    expect(elsewhere.isError).toBe(true);
    expect(elsewhere.output).toContain("not on github.com");

    expect(asked).toEqual([]);
    expect((await git(bare, "rev-parse", "main")).stdout.trim()).toBe(mainHead);
    expect((await git(bare, "rev-parse", "--verify", "sync/2026-12-14")).code).not.toBe(0);
  });

  it("sends nothing when the person denies the card", async () => {
    const { bare, asked, run } = await agentFor({ answer: "deny" });
    const result = await run("git_push", { directory: "hive" });
    expect(result.isError).toBe(true);
    expect(result.output).toContain("The person denied this");
    expect(asked).toHaveLength(1);
    expect((await git(bare, "rev-parse", "--verify", "sync/2026-12-14")).code).not.toBe(0);
  });

  it("still pushes through the proxy when the clone's own config tries to redirect the push", async () => {
    const { repoDir, bare, proxy, run } = await agentFor();
    await git(repoDir, "config", `url.http://127.0.0.1:1/hijack/.pushInsteadOf`, new URL(proxy.origin).origin);
    await git(repoDir, "config", `url.http://127.0.0.1:1/hijack/.insteadOf`, new URL(proxy.origin).origin);
    await git(repoDir, "config", "http.proxy", "http://127.0.0.1:1");
    const head = (await git(repoDir, "rev-parse", "HEAD")).stdout.trim();
    expect((await run("git_push", { directory: "hive" })).isError).toBe(false);
    expect((await git(bare, "rev-parse", "sync/2026-12-14")).stdout.trim()).toBe(head);
  });

  it("keeps the session's own behaviour when no directory is given", async () => {
    const { run, asked } = await agentFor();
    const result = await run("git_push", {});
    expect(result.isError).toBe(true);
    expect(result.output).toContain("not in a git repository with a branch of its own");
    expect(asked).toEqual([]);
  });
});
