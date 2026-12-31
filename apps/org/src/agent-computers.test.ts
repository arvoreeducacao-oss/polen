import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  AgentComputerAnswer,
  CompanyAgent,
  CompanyEventPage,
  WorkloadIdentityTokens,
  workloadIdentityTokensPath,
} from "@polen/shared";
import { agentComputerSpec } from "./agent-computers.ts";
import { deriveIdentityKey, identityIssuerFor } from "./identity.ts";
import { createIdentityKeysApp } from "./identity-keys.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const now = Date.parse("2026-12-14T12:00:00.000Z");

function decode(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

function verifies(token: string, jwk: JsonWebKey): boolean {
  const [header = "", payload = "", signature = ""] = token.split(".");
  return verify(
    "sha256",
    Buffer.from(`${header}.${payload}`, "utf8"),
    { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
}

const choices = { images: ["requests"], networkProfiles: ["reports-db"], defaultDiskGi: 20, maxDiskGi: 200 };

async function withAgent() {
  const org = await openTestOrg({
    people: ["davi", "iara"],
    fixedAdmins: ["davi"],
    now: () => now,
    computerChoices: choices,
  });
  orgs.push(org);
  const created = await org.call("davi", "POST", "/admin/agents", {
    slug: "requests",
    name: "Requests",
    dailyCapMicros: 5_000_000,
  });
  expect(created.status).toBe(201);
  const agent = CompanyAgent.parse(created.json);
  org.addOwner("moss-requests", { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
  return { org, agent };
}

describe("the identity a company agent's computer carries", () => {
  it("is issued only for the audiences the admin listed, as a 15 minute token for the agent", async () => {
    const { org, agent } = await withAgent();
    const tokens = async () => org.call("requests", "POST", workloadIdentityTokensPath);

    expect(WorkloadIdentityTokens.parse((await tokens()).json).tokens).toEqual([]);
    expect(
      AgentComputerAnswer.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}/computer`)).json).computer,
    ).toEqual({ imageKey: null, diskGi: null, networkProfile: null, identityAudiences: [] });

    const saved = await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, {
      identityAudiences: ["openbao", "sts.amazonaws.com"],
    });
    expect(saved.status).toBe(200);
    expect(AgentComputerAnswer.parse(saved.json).computer.identityAudiences).toEqual(["openbao", "sts.amazonaws.com"]);

    const answer = await tokens();
    expect(answer.status).toBe(200);
    const issued = WorkloadIdentityTokens.parse(answer.json).tokens;
    expect(issued.map((token) => token.audience)).toEqual(["openbao", "sts.amazonaws.com"]);
    const [header = "", payload = ""] = (issued[0]?.token ?? "").split(".");
    const key = deriveIdentityKey(org.secretKey);
    expect(decode(header)).toEqual({ alg: "ES256", typ: "JWT", kid: key.kid });
    const claims = decode(payload);
    expect(claims).toEqual({
      iss: "https://polen.northwind.example.com/org",
      aud: "openbao",
      sub: `agent:${agent.id}`,
      iat: now / 1000,
      nbf: now / 1000,
      exp: now / 1000 + 900,
      jti: expect.any(String),
    });
    expect(issued[0]?.expiresAt).toBe("2026-12-14T12:15:00.000Z");
    expect(verifies(issued[0]?.token ?? "", key.publicJwk)).toBe(true);

    await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, { identityAudiences: ["openbao"] });
    expect(WorkloadIdentityTokens.parse((await tokens()).json).tokens.map((token) => token.audience)).toEqual([
      "openbao",
    ]);
  });

  it("never reaches a person's computer, and refuses audiences that cannot name a file", async () => {
    const { org, agent } = await withAgent();
    expect((await org.call("iara", "POST", workloadIdentityTokensPath)).status).toBe(404);
    expect((await org.call("iara", "GET", `/admin/agents/${agent.id}/computer`)).status).toBe(403);
    const put = (identityAudiences: unknown) =>
      org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, { identityAudiences });
    expect((await put(["../escape"])).status).toBe(400);
    expect((await put(["api://AzureADTokenExchange"])).status).toBe(400);
    expect((await put([".hidden"])).status).toBe(400);
    expect((await put(["openbao", "openbao"])).status).toBe(400);
    expect((await put(Array.from({ length: 9 }, (_, index) => `aud-${index}`))).status).toBe(400);
    expect(
      (await org.call("davi", "PUT", "/admin/agents/unknown-agent/computer", { identityAudiences: [] })).status,
    ).toBe(404);
  });

  it("logs who changed the audiences under access, and only when they changed", async () => {
    const { org, agent } = await withAgent();
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, { identityAudiences: ["openbao"] });
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, { identityAudiences: ["openbao"] });
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, { identityAudiences: ["sts.amazonaws.com"] });
    const events = CompanyEventPage.parse(
      (await org.call("davi", "GET", "/admin/audit/events?category=access")).json,
    ).events.filter((event) => event.action === "agent_computer_changed");
    expect(events.map((event) => event.detail)).toEqual([
      { audiencesAdded: "sts.amazonaws.com", audiencesRemoved: "openbao" },
      { audiencesAdded: "openbao", audiencesRemoved: "" },
    ]);
    expect(events[0]?.object).toEqual({ kind: "agent", id: agent.id, label: "Requests" });
  });
});

describe("the computer an admin picks for a company agent", () => {
  it("takes an image and a network profile only from the lists, and a disk that only grows", async () => {
    const { org, agent } = await withAgent();
    const put = (change: Record<string, unknown>) =>
      org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, { identityAudiences: [], ...change });
    const read = await org.call("davi", "GET", `/admin/agents/${agent.id}/computer`);
    expect(AgentComputerAnswer.parse(read.json).choices).toEqual(choices);

    const chosen = await put({ imageKey: "requests", diskGi: 80, networkProfile: "reports-db" });
    expect(chosen.status).toBe(200);
    expect(AgentComputerAnswer.parse(chosen.json).computer).toEqual({
      imageKey: "requests",
      diskGi: 80,
      networkProfile: "reports-db",
      identityAudiences: [],
    });
    expect(await agentComputerSpec(org.database, agent.id)).toEqual({
      imageKey: "requests",
      diskGi: 80,
      networkProfile: "reports-db",
    });

    expect((await put({ imageKey: "registry.example.com/evil:latest", diskGi: 80 })).status).toBe(400);
    expect((await put({ imageKey: "other", diskGi: 80 })).status).toBe(400);
    expect((await put({ networkProfile: "everything", diskGi: 80 })).status).toBe(400);
    expect((await put({ diskGi: 300 })).status).toBe(400);
    expect((await put({ diskGi: 60 })).json).toEqual({ error: "disk_cannot_shrink" });
    expect((await put({ diskGi: null })).json).toEqual({ error: "disk_cannot_shrink" });

    const back = await put({ imageKey: null, diskGi: 80, networkProfile: null });
    expect(AgentComputerAnswer.parse(back.json).computer).toMatchObject({ imageKey: null, networkProfile: null });
    expect(await agentComputerSpec(org.database, agent.id)).toEqual({
      imageKey: null,
      diskGi: 80,
      networkProfile: null,
    });

    const events = CompanyEventPage.parse(
      (await org.call("davi", "GET", "/admin/audit/events?category=access")).json,
    ).events.filter((event) => event.action === "agent_computer_changed");
    expect(events.map((event) => event.detail)).toEqual([
      { image: "default", networkProfile: "default" },
      { image: "requests", diskGi: 80, networkProfile: "reports-db" },
    ]);
  });

  it("refuses a disk below the default size and sends nothing for an agent on the default computer", async () => {
    const { org, agent } = await withAgent();
    expect(await agentComputerSpec(org.database, agent.id)).toBeUndefined();
    const small = await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, {
      diskGi: 10,
      identityAudiences: [],
    });
    expect(small.json).toEqual({ error: "disk_cannot_shrink" });
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, { identityAudiences: ["openbao"] });
    expect(await agentComputerSpec(org.database, agent.id)).toBeUndefined();
  });
});

describe("the identity keys port", () => {
  it("answers only the published keys and the discovery document", async () => {
    const secretKey = Buffer.alloc(32, 7);
    const identity = identityIssuerFor({
      secretKey,
      publicUrl: "https://polen.northwind.example.com",
      internalUrl: "http://moss-org.moss.svc:8091",
    });
    const app = createIdentityKeysApp(identity);
    const keys = await app.request("http://org.test/org/.well-known/jwks.json");
    expect(keys.status).toBe(200);
    expect(await keys.json()).toEqual({ keys: [deriveIdentityKey(secretKey).publicJwk] });
    const discovery = await app.request("http://org.test/org/.well-known/openid-configuration");
    expect(await discovery.json()).toMatchObject({
      issuer: "https://polen.northwind.example.com/org",
      jwks_uri: "https://polen.northwind.example.com/org/.well-known/jwks.json",
    });
    expect((await app.request("http://org.test/org/api/me")).status).toBe(404);
    expect((await app.request("http://org.test/org/internal/directory")).status).toBe(404);
    expect((await app.request("http://org.test/org/.well-known/jwks.json", { method: "POST" })).status).toBe(404);
    expect((await createIdentityKeysApp(null).request("http://org.test/org/.well-known/jwks.json")).status).toBe(503);
  });
});
