import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkloadIdentityTokens } from "@polen/shared";
import {
  WorkloadIdentityFiles,
  identityIdlePollMs,
  identityRetryMs,
  identityStartLimitMs,
  identityStartRetryMs,
  tokenFileName,
  type IdentityTokenClient,
} from "./workload-identity.ts";

const folders: string[] = [];

afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

const now = Date.parse("2026-12-14T12:00:00.000Z");
const in15Minutes = "2026-12-14T12:15:00.000Z";

function jwt(label: string): string {
  return `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(label).toString("base64url")}.c2lnbmF0dXJl`;
}

async function folder(): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), "identity-"));
  folders.push(made);
  return made;
}

function scripted(answers: (WorkloadIdentityTokens | "refused" | null | Error)[]): IdentityTokenClient {
  return {
    identityTokens: async () => {
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next ?? null;
    },
  };
}

describe("the identity files on an agent's computer", () => {
  it("writes one owner-only file per audience and renews at two thirds of the token's life", async () => {
    const directory = await folder();
    const files = new WorkloadIdentityFiles({
      directory,
      now: () => now,
      client: scripted([
        {
          tokens: [
            { audience: "openbao", token: jwt("first"), expiresAt: in15Minutes },
            { audience: "sts.amazonaws.com", token: jwt("aws"), expiresAt: in15Minutes },
          ],
        },
        { tokens: [{ audience: "openbao", token: jwt("second"), expiresAt: in15Minutes }] },
      ]),
    });

    expect(await files.refresh()).toBe(600_000);
    expect((await readdir(directory)).sort()).toEqual(["openbao.jwt", "sts.amazonaws.com.jwt"]);
    expect(await readFile(join(directory, "openbao.jwt"), "utf8")).toBe(jwt("first"));
    expect((await stat(join(directory, "openbao.jwt"))).mode & 0o777).toBe(0o400);

    expect(await files.refresh()).toBe(600_000);
    expect(await readdir(directory)).toEqual(["openbao.jwt"]);
    expect(await readFile(join(directory, "openbao.jwt"), "utf8")).toBe(jwt("second"));
  });

  it("keeps the last tokens and retries soon when the company service does not answer", async () => {
    const directory = await folder();
    const files = new WorkloadIdentityFiles({
      directory,
      now: () => now,
      client: scripted([
        { tokens: [{ audience: "openbao", token: jwt("kept"), expiresAt: in15Minutes }] },
        null,
        new Error("offline"),
      ]),
    });
    await files.refresh();
    expect(await files.refresh()).toBe(identityRetryMs);
    expect(await files.refresh()).toBe(identityRetryMs);
    expect(await readFile(join(directory, "openbao.jwt"), "utf8")).toBe(jwt("kept"));
  });

  it("checks again every few minutes while the agent has no audience, and stops for good when refused", async () => {
    const directory = await folder();
    await writeFile(join(directory, "old.jwt"), jwt("old"));
    await writeFile(join(directory, ".openbao.jwt.abc.partial"), "half");
    const files = new WorkloadIdentityFiles({
      directory,
      now: () => now,
      client: scripted([{ tokens: [] }, "refused"]),
    });
    expect(await files.refresh()).toBe(identityIdlePollMs);
    expect(await readdir(directory)).toEqual([]);
    await writeFile(join(directory, "stale.jwt"), jwt("stale"));
    expect(await files.refresh()).toBeNull();
    expect(await readdir(directory)).toEqual([]);
  });

  it("schedules itself from the answer and stops scheduling when stopped", async () => {
    const directory = await folder();
    const scheduled: number[] = [];
    let run: (() => void) | null = null;
    const files = new WorkloadIdentityFiles({
      directory,
      now: () => now,
      client: scripted([{ tokens: [{ audience: "openbao", token: jwt("a"), expiresAt: in15Minutes }] }]),
      schedule: (callback, ms) => {
        scheduled.push(ms);
        run = callback;
        return setTimeout(() => undefined, 0);
      },
      cancel: clearTimeout,
    });
    files.start();
    expect(scheduled).toEqual([0]);
    (run as unknown as () => void)();
    await expect.poll(() => scheduled.length).toBe(2);
    expect(scheduled[1]).toBe(600_000);
    files.stop();
    (run as unknown as () => void)();
    await files.refresh();
    expect(scheduled).toHaveLength(2);
  });

  it("retries every second while the computer starts, and says it is ready once the tokens are written", async () => {
    const directory = await folder();
    const scheduled: number[] = [];
    const runs: (() => void)[] = [];
    const files = new WorkloadIdentityFiles({
      directory,
      now: () => now,
      client: scripted([
        new Error("timeout"),
        null,
        { tokens: [{ audience: "openbao", token: jwt("a"), expiresAt: in15Minutes }] },
        null,
      ]),
      schedule: (callback, ms) => {
        scheduled.push(ms);
        runs.push(callback);
        return setTimeout(() => undefined, 0);
      },
    });
    files.start();
    let ready = false;
    const waiting = files.ready().then(async () => {
      ready = true;
      return readdir(directory);
    });
    runs[0]?.();
    await expect.poll(() => scheduled.length).toBe(2);
    runs[1]?.();
    await expect.poll(() => scheduled.length).toBe(3);
    expect(ready).toBe(false);
    runs[2]?.();
    expect(await waiting).toEqual(["openbao.jwt"]);
    await expect.poll(() => scheduled.length).toBe(4);
    runs[3]?.();
    await expect.poll(() => scheduled.length).toBe(5);
    expect(scheduled).toEqual([0, identityStartRetryMs, identityStartRetryMs, 600_000, identityRetryMs]);
    files.stop();
  });

  it("is ready at once when the company refuses or gives no audience, and stops waiting at the limit", async () => {
    for (const answer of ["refused", { tokens: [] }] as const) {
      const files = new WorkloadIdentityFiles({
        directory: await folder(),
        client: scripted([answer === "refused" ? answer : { tokens: [] }]),
      });
      files.start();
      await files.ready();
      files.stop();
    }
    vi.useFakeTimers();
    try {
      const silent = new WorkloadIdentityFiles({
        directory: "/nowhere",
        client: { identityTokens: () => new Promise(() => undefined) },
      });
      silent.start();
      let ready = false;
      void silent.ready().then(() => {
        ready = true;
      });
      await vi.advanceTimersByTimeAsync(identityStartLimitMs - 1);
      expect(ready).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(ready).toBe(true);
      silent.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("names a file only after an audience that is safe as a file name", () => {
    expect(tokenFileName("openbao")).toBe("openbao.jwt");
    expect(tokenFileName("../etc/passwd")).toBeNull();
    expect(tokenFileName(".hidden")).toBeNull();
    expect(tokenFileName(" openbao")).toBeNull();
  });
});
