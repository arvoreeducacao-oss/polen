import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "./app.ts";
import { loadConfig, takeMasterKey } from "./config.ts";
import { openDatabase } from "./db/client.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("engine secrets in the environment", () => {
  it("takes the master key out of the environment once it is read", () => {
    const env: NodeJS.ProcessEnv = { POLEN_MASTER_KEY: randomBytes(32).toString("base64"), PATH: "/usr/bin" };
    expect(takeMasterKey(env)).toHaveLength(44);
    expect(env).toEqual({ PATH: "/usr/bin" });
    expect(takeMasterKey({ POLEN_MASTER_KEY: "" })).toBeUndefined();
  });

  it("leaves no master key behind for the CLIs it starts", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "polen-env-"));
    process.env.POLEN_MASTER_KEY = randomBytes(32).toString("base64");
    const engine = await createEngine(
      { mode: "local", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [] },
      { database: await openDatabase({ memory: true }), cliEnv: { PATH: "" } },
    );
    cleanups.push(() => {
      engine.close();
      rmSync(dataDir, { recursive: true, force: true });
    });
    expect(process.env.POLEN_MASTER_KEY).toBeUndefined();
  });
});

describe("where the cloud computer keeps projects", () => {
  it("uses /work in server mode unless POLEN_WORK_ROOT says otherwise, and nothing locally", () => {
    const server = {
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-0a1b2c3d4e5f60718293",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.example.com",
    };
    expect(loadConfig(server).workRoot).toBe("/work");
    expect(loadConfig({ ...server, POLEN_WORK_ROOT: "/srv/projects/" }).workRoot).toBe("/srv/projects");
    expect(loadConfig({ POLEN_DATA_DIR: "/tmp/moss-test" }).workRoot).toBeUndefined();
    expect(() => loadConfig({ ...server, POLEN_WORK_ROOT: "projects" })).toThrow();
    expect(loadConfig(server).browserExecutable).toBeUndefined();
    expect(loadConfig({ ...server, POLEN_BROWSER_EXECUTABLE: "/usr/bin/chromium" }).browserExecutable).toBe(
      "/usr/bin/chromium",
    );
  });
});

describe("server mode", () => {
  it("reads the Drive address and keeps only its origin", () => {
    const config = loadConfig({
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-ada",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.northwind.example.com",
      POLEN_DRIVE_URL: "http://drive.internal:8090/drive/api",
    });
    expect(config.server?.driveUrl).toBe("http://drive.internal:8090");
  });

  it("reads the organization service's address and keeps only its origin", () => {
    const config = loadConfig({
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-ada",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.northwind.example.com",
      POLEN_ORG_URL: "http://org.internal:8091/org/api",
    });
    expect(config.server?.orgUrl).toBe("http://org.internal:8091");
    expect(() => loadConfig({ POLEN_MODE: "server", POLEN_ORG_URL: "ftp://org.internal" })).toThrow();
  });

  it("reads the GitHub client id and the git proxy port, with 4311 by default", () => {
    const server = {
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-ada",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.northwind.example.com",
    };
    expect(loadConfig(server).server).toMatchObject({ gitProxyPort: 4311 });
    expect(loadConfig(server).server?.githubClientId).toBeUndefined();
    expect(
      loadConfig({ ...server, POLEN_GITHUB_CLIENT_ID: "Iv1.northwind", POLEN_GIT_PROXY_PORT: "4400" }).server,
    ).toMatchObject({ githubClientId: "Iv1.northwind", gitProxyPort: 4400 });
    expect(() => loadConfig({ ...server, POLEN_GITHUB_CLIENT_ID: "bad id" })).toThrow();
  });

  it("reads the company hosts a computer reaches inside the cluster, and refuses a malformed list", () => {
    const server = {
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-ada",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.northwind.example.com",
    };
    expect(loadConfig(server).server?.internalHosts).toBeUndefined();
    expect(loadConfig({ ...server, POLEN_INTERNAL_HOSTS: " " }).server?.internalHosts).toBeUndefined();
    const config = loadConfig({
      ...server,
      POLEN_INTERNAL_HOSTS: "wiki.northwind.example.com=http://wiki.wiki.svc.cluster.local:3000",
    });
    expect([...(config.server?.internalHosts ?? [])]).toEqual([
      ["wiki.northwind.example.com", "http://wiki.wiki.svc.cluster.local:3000"],
    ]);
    expect(() => loadConfig({ ...server, POLEN_INTERNAL_HOSTS: "wiki.northwind.example.com" })).toThrow();
  });

  it("leaves the Drive out when no address is set", () => {
    const config = loadConfig({
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-ada",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.northwind.example.com",
    });
    expect(config.server?.driveUrl).toBeUndefined();
  });
});
