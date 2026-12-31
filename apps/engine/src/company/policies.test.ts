import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DeviceCallVerifier, deviceHeader } from "@polen/identity/device";
import { defaultCompanyPolicies, type CompanyPolicies } from "@polen/shared";
import { createEngine } from "../app.ts";
import { testIdentity } from "../auth/test-identity.ts";
import { openDatabase, type DatabaseHandle } from "../db/client.ts";
import { conversations, files, messageVersions, messages } from "../db/schema.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { CompanyRetention } from "./retention.ts";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function myCompany(policies: CompanyPolicies) {
  return {
    version: "v1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
    connections: [],
    limit: {
      spentMicros: 0,
      limitMicros: null,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies,
    connectors: { allowed: [], custom: "blocked" },
    skills: [],
    ownSkills: true,
  };
}

async function companyEngine(policies: CompanyPolicies) {
  const orgKey = randomBytes(32);
  const identity = testIdentity("https://polen.example.com");
  const verifier = new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "computer" && device.name === identity.server.computer ? orgKey : null),
    firstUse: async () => true,
  });
  const org = createServer((request, response) => {
    const header = request.headers[deviceHeader];
    void verifier
      .verify({
        method: request.method ?? "GET",
        target: request.url ?? "/",
        body: "",
        header: Array.isArray(header) ? null : header,
      })
      .then((result) => {
        if (!result.ok || request.url !== "/org/api/me") {
          response.writeHead(result.ok ? 404 : 401, { "content-type": "application/json" });
          response.end("{}");
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(myCompany(policies)));
      });
  });
  await new Promise<void>((resolve) => org.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => org.close(() => resolve())));
  const dataDir = mkdtempSync(join(tmpdir(), "polen-policies-"));
  const engine = await createEngine(
    {
      mode: "server",
      dataDir,
      host: "127.0.0.1",
      port: 4999,
      webDir: null,
      devOrigins: [],
      server: { ...identity.server, orgUrl: `http://127.0.0.1:${(org.address() as AddressInfo).port}` },
    },
    {
      keys: new MemoryKeyStore(),
      database: await openDatabase({ memory: true }),
      cliEnv: { PATH: "" },
      identityKey: identity.key,
      orgKey,
    },
  );
  cleanups.push(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return (method: string, path: string, body?: unknown) =>
    engine.app.request(`http://computer.internal${path}`, {
      method,
      headers: {
        ...identity.headers(method, path),
        ...(method === "GET" ? {} : { "x-polen": "1", "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

describe("the company's privacy policies on the engine", () => {
  it("refuses a new incognito chat when the company turned incognito off, and allows ordinary chats", async () => {
    const call = await companyEngine({
      ...defaultCompanyPolicies,
      privacy: { ...defaultCompanyPolicies.privacy, incognito: false },
    });
    const refused = await call("POST", "/api/conversations", { kind: "chat", incognito: true });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "incognito_off" });
    expect((await call("POST", "/api/conversations", { kind: "chat" })).status).toBe(201);
  });

  it("still opens incognito chats when the company allows them", async () => {
    const call = await companyEngine(defaultCompanyPolicies);
    expect((await call("POST", "/api/conversations", { kind: "chat", incognito: true })).status).toBe(201);
  });
});

describe("the company's retention on the engine", () => {
  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-11-26T12:00:00.000Z");
  const at = (daysAgo: number) => new Date(now - daysAgo * day).toISOString();

  async function seeded() {
    const handle: DatabaseHandle = await openDatabase({ memory: true });
    cleanups.push(() => handle.close());
    const dir = mkdtempSync(join(tmpdir(), "polen-retention-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const conversation = (id: string, updatedDaysAgo: number) => ({
      id,
      title: id,
      kind: "chat",
      projectId: null,
      modelConnectionId: null,
      modelId: null,
      effort: null,
      pinned: false,
      incognito: false,
      archivedAt: null,
      createdAt: at(400),
      updatedAt: at(updatedDaysAgo),
      deletedAt: null,
    });
    await handle.db.insert(conversations).values([conversation("chat_old", 120), conversation("chat_live", 1)]);
    const message = (id: string, conversationId: string, seq: number, daysAgo: number) => ({
      id,
      conversationId,
      seq,
      role: "user",
      partsJson: JSON.stringify([{ type: "text", text: id }]),
      status: "done",
      createdAt: at(daysAgo),
    });
    await handle.db
      .insert(messages)
      .values([
        message("msg_old_1", "chat_old", 0, 120),
        message("msg_live_old", "chat_live", 0, 100),
        message("msg_live_new", "chat_live", 1, 1),
      ]);
    await handle.db.insert(messageVersions).values({
      id: "ver_old",
      conversationId: "chat_live",
      anchorSeq: 0,
      anchorRole: "user",
      keysJson: "[]",
      active: 0,
      createdAt: at(100),
    });
    const oldPath = join(dir, "old.pdf");
    const newPath = join(dir, "new.pdf");
    writeFileSync(oldPath, "old");
    writeFileSync(newPath, "new");
    const file = (id: string, storagePath: string, daysAgo: number, conversationId: string | null) => ({
      id,
      name: `${id}.pdf`,
      mime: "application/pdf",
      size: 3,
      storagePath,
      conversationId,
      createdAt: at(daysAgo),
    });
    const libraryPath = join(dir, "library.pdf");
    writeFileSync(libraryPath, "library");
    await handle.db
      .insert(files)
      .values([
        file("file_old", oldPath, 100, "chat_live"),
        file("file_new", newPath, 1, "chat_live"),
        file("file_library", libraryPath, 200, null),
      ]);
    return { handle, oldPath, newPath, libraryPath };
  }

  it("removes messages, attachments and empty chats older than the company's retention, keeping the rest", async () => {
    const { handle, oldPath, newPath, libraryPath } = await seeded();
    const retention = new CompanyRetention({
      db: handle.db,
      policies: async () => ({
        ...defaultCompanyPolicies,
        privacy: { ...defaultCompanyPolicies.privacy, chatRetentionDays: 30 },
      }),
      now: () => now,
    });
    expect(await retention.purge()).toEqual({ messages: 2, conversations: 1, files: 1 });
    expect((await handle.db.select().from(messages)).map((row) => row.id)).toEqual(["msg_live_new"]);
    expect((await handle.db.select().from(conversations)).map((row) => row.id)).toEqual(["chat_live"]);
    expect(await handle.db.select().from(messageVersions)).toEqual([]);
    expect((await handle.db.select().from(files)).map((row) => row.id).sort()).toEqual(["file_library", "file_new"]);
    expect(existsSync(oldPath)).toBe(false);
    expect(existsSync(newPath)).toBe(true);
    expect(existsSync(libraryPath)).toBe(true);
  });

  it("keeps everything without a retention or without a company", async () => {
    const { handle } = await seeded();
    const keepAll = new CompanyRetention({
      db: handle.db,
      policies: async () => ({
        ...defaultCompanyPolicies,
        privacy: { ...defaultCompanyPolicies.privacy, chatRetentionDays: null },
      }),
      now: () => now,
    });
    expect(await keepAll.purge()).toBeNull();
    expect(
      await new CompanyRetention({ db: handle.db, policies: async () => null, now: () => now }).purge(),
    ).toBeNull();
    expect(await handle.db.select().from(messages)).toHaveLength(3);
  });
});
