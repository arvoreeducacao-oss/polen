import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { deriveComputerKey, deriveDriveKey, deriveOrgKey } from "@polen/identity";
import { computerNameFor } from "../computers.ts";
import { KubernetesApi, httpTransport } from "./client.ts";
import {
  KubernetesComputers,
  restartsPerSweep,
  saveActivityEveryMs,
  updateWhenIdleMs,
  type ComputerChoices,
} from "./computers.ts";
import { parseComputerChoices } from "./choices.ts";
import {
  TemplateError,
  computerResourceNames,
  lastActiveAnnotation,
  nextTaskAnnotation,
  parseComputerTemplate,
  renderComputer,
  templateAnnotation,
} from "./template.ts";

const issuer = "https://accounts.google.com";
const master = randomBytes(32);
const ada = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const templateText = `
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: anything
  namespace: somewhere-else
  labels:
    app.kubernetes.io/name: moss-computer
spec:
  replicas: 3
  selector:
    matchLabels:
      app: wrong
  template:
    metadata:
      labels:
        app.kubernetes.io/name: moss-computer
    spec:
      containers:
        - name: engine
          image: registry.example.com/moss-computer:1.0.0
          env:
            - name: POLEN_COMPUTER
              value: __POLEN_COMPUTER__
            - name: POLEN_OWNER
              value: __POLEN_OWNER__
          envFrom:
            - secretRef:
                name: __POLEN_SECRET__
  volumeClaimTemplates:
    - metadata:
        name: home
      spec:
        accessModes: [ReadWriteOnce]
        resources:
          requests:
            storage: 10Gi
---
apiVersion: v1
kind: Service
metadata:
  name: anything
spec:
  selector:
    app: wrong
  ports:
    - name: http
      port: 4310
      targetPort: 4310
`;

type Stored = Record<string, unknown> & {
  metadata: { name: string; annotations?: Record<string, string>; labels?: Record<string, string> };
  spec?: { replicas?: number };
  status?: { readyReplicas?: number };
};

async function fakeKubernetes() {
  const sets = new Map<string, Stored>();
  const services = new Map<string, Stored>();
  const secrets = new Map<string, Stored>();
  const claims = new Map<string, Stored>();
  const pods = new Map<string, Stored>();
  const calls: string[] = [];
  const server: Server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += String(chunk);
    const body = text ? (JSON.parse(text) as Stored) : null;
    const url = new URL(request.url ?? "/", "http://kubernetes.invalid");
    calls.push(`${request.method} ${url.pathname}`);
    const reply = (status: number, value: unknown) => {
      response.statusCode = status;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(value));
    };
    const setMatch = /^\/apis\/apps\/v1\/namespaces\/moss\/statefulsets(?:\/([^/]+))?(\/scale)?$/.exec(url.pathname);
    const coreMatch =
      /^\/api\/v1\/namespaces\/moss\/(services|secrets|persistentvolumeclaims|pods)(?:\/([^/]+))?$/.exec(url.pathname);
    if (setMatch) {
      const [, name, scale] = setMatch;
      if (!name && request.method === "GET") {
        const selector = url.searchParams.get("labelSelector") ?? "";
        const oneOf = /^(\S+) in \((.+)\)$/.exec(selector);
        const [key, values] = oneOf
          ? [oneOf[1], (oneOf[2] ?? "").split(",")]
          : [selector.split("=")[0], [selector.split("=")[1]]];
        return reply(200, {
          items: [...sets.values()].filter((set) => key && values.includes(set.metadata.labels?.[key])),
        });
      }
      if (!name && request.method === "POST" && body) {
        if (sets.has(body.metadata.name)) return reply(409, {});
        sets.set(body.metadata.name, { ...body, status: { readyReplicas: 0 } });
        return reply(201, body);
      }
      const existing = name ? sets.get(name) : undefined;
      if (!existing) return reply(404, {});
      if (request.method === "GET") return reply(200, existing);
      if (request.method === "PATCH" && scale && body) {
        existing.spec = { ...existing.spec, replicas: body.spec?.replicas };
        if (!body.spec?.replicas) existing.status = { readyReplicas: 0 };
        return reply(200, existing);
      }
      if (request.method === "PATCH" && Array.isArray(body)) {
        for (const operation of body as { op: string; path: string; value: unknown }[]) {
          if (operation.op === "replace" && operation.path === "/spec/template") {
            (existing.spec as Record<string, unknown>).template = operation.value;
            existing.status = { readyReplicas: 0 };
          } else if (operation.op === "add" && operation.path.startsWith("/metadata/annotations/")) {
            const key = operation.path
              .slice("/metadata/annotations/".length)
              .replaceAll("~1", "/")
              .replaceAll("~0", "~");
            existing.metadata.annotations = { ...existing.metadata.annotations, [key]: String(operation.value) };
          }
        }
        return reply(200, existing);
      }
      if (request.method === "PATCH" && body) {
        const merged: Record<string, string> = { ...existing.metadata.annotations };
        for (const [key, value] of Object.entries(body.metadata.annotations ?? {}) as [string, string | null][]) {
          if (value === null) delete merged[key];
          else merged[key] = value;
        }
        existing.metadata.annotations = merged;
        return reply(200, existing);
      }
    }
    if (coreMatch) {
      const [, kind, name] = coreMatch;
      const store = kind === "services" ? services : kind === "secrets" ? secrets : kind === "pods" ? pods : claims;
      if (name && request.method === "PATCH" && kind === "pods" && body) {
        const pod = store.get(name);
        if (!pod) return reply(404, {});
        const labels: Record<string, string> = { ...pod.metadata.labels };
        for (const [key, value] of Object.entries(body.metadata.labels ?? {}) as [string, string | null][]) {
          if (value === null) delete labels[key];
          else labels[key] = value;
        }
        pod.metadata.labels = labels;
        return reply(200, pod);
      }
      if (name && request.method === "GET") return store.has(name) ? reply(200, store.get(name)) : reply(404, {});
      if (name && request.method === "PATCH" && kind === "persistentvolumeclaims" && body) {
        const claim = store.get(name);
        if (!claim) return reply(404, {});
        claim.spec = body.spec as Stored["spec"];
        return reply(200, claim);
      }
      if (name && request.method === "PUT" && body) {
        if (!store.has(name)) return reply(404, {});
        store.set(name, body);
        return reply(200, body);
      }
      if (!name && request.method === "POST" && body) {
        if (store.has(body.metadata.name)) return reply(409, {});
        store.set(body.metadata.name, body);
        return reply(201, body);
      }
    }
    reply(400, {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, sets, services, secrets, claims, pods, calls };
}

async function setup(
  text = templateText,
  options: {
    driveMasterKey?: Buffer;
    orgMasterKey?: Buffer;
    failSecretWrites?: boolean;
    log?: (line: string) => void;
    choices?: ComputerChoices;
    resourcePrefix?: string;
  } = {},
) {
  const cluster = await fakeKubernetes();
  let clock = Date.parse("2026-11-25T12:00:00Z");
  const access = { blocked: new Set<string>(), unreadable: false };
  const http = httpTransport(cluster.base);
  const computers = new KubernetesComputers({
    api: new KubernetesApi({
      transport: async (request) =>
        options.failSecretWrites && request.method === "PUT" && request.path.includes("/secrets/")
          ? { status: 500, body: {} }
          : http(request),
      namespace: "moss",
    }),
    issuer,
    template: parseComputerTemplate(text),
    identityMasterKey: master,
    driveMasterKey: options.driveMasterKey ?? null,
    orgMasterKey: options.orgMasterKey ?? null,
    port: 4310,
    idleSeconds: 30 * 60,
    now: () => clock,
    ...(options.log ? { log: options.log } : {}),
    ...(options.choices ? { choices: options.choices } : {}),
    ...(options.resourcePrefix ? { resourcePrefix: options.resourcePrefix } : {}),
    blocked: async (name) => {
      if (access.unreadable) throw new Error("state unavailable");
      return access.blocked.has(name);
    },
    sweep: false,
  });
  cleanups.push(() => computers.close());
  return {
    cluster,
    computers,
    access,
    name: computerNameFor(issuer, ada),
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}

describe("one computer per person on Kubernetes", () => {
  it("creates the person's keys, service and stateful set on first visit", async () => {
    const { cluster, computers, name } = await setup();
    expect(await computers.open(ada)).toEqual({ state: "starting", name });
    const set = cluster.sets.get(name) as Stored & { spec: Record<string, unknown> };
    expect(set.metadata).toMatchObject({
      name,
      labels: { "moss/computer": name, "polen.dev/computer": name, "app.kubernetes.io/managed-by": "moss-gateway" },
      annotations: { "moss/owner": "ada@northwind.example.com", "polen.dev/owner": "ada@northwind.example.com" },
    });
    expect(set.metadata).not.toHaveProperty("namespace");
    expect(set.spec).toMatchObject({
      replicas: 1,
      serviceName: name,
      selector: { matchLabels: { "moss/computer": name } },
    });
    const container = JSON.stringify(set.spec.template);
    expect(container).toContain(`"value":"${name}"`);
    expect(container).toContain('"value":"ada@northwind.example.com"');
    expect(container).toContain(`"name":"${name}-keys"`);
    expect(cluster.services.get(name)?.spec).toMatchObject({ selector: { "moss/computer": name } });
    const secret = cluster.secrets.get(`${name}-keys`) as Stored & { stringData: Record<string, string> };
    expect(secret.stringData.POLEN_IDENTITY_KEY).toBe(deriveComputerKey(master, name).toString("base64"));
    expect(Buffer.from(secret.stringData.POLEN_MASTER_KEY ?? "", "base64")).toHaveLength(32);
    expect(secret.stringData.POLEN_DRIVE_KEY).toBeUndefined();
    expect(secret.stringData.POLEN_ORG_KEY).toBeUndefined();
  });

  it("says which computer kept no service keys when it cannot write them, and still starts it", async () => {
    const driveMaster = randomBytes(32);
    const lines: string[] = [];
    const { cluster, computers, name } = await setup(templateText, {
      driveMasterKey: driveMaster,
      failSecretWrites: true,
      log: (line) => lines.push(line),
    });
    await computers.open(ada);
    cluster.secrets.set(`${name}-keys`, {
      metadata: { name: `${name}-keys` },
      data: { POLEN_IDENTITY_KEY: "aWRlbnRpdHk=", POLEN_MASTER_KEY: "bWFzdGVy" },
    });
    (cluster.sets.get(name) as Stored).spec = { replicas: 0 };
    expect(await computers.open(ada)).toEqual({ state: "starting", name });
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(1);
    expect(lines).toEqual([`polen-gateway: service keys not written for ${name}`]);
    expect(lines.join("")).not.toContain(deriveDriveKey(driveMaster, name).toString("base64"));
  });

  it("knows who each computer belongs to, and fills it in for computers made before", async () => {
    const { cluster, computers, name } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    expect(set.metadata.annotations).toMatchObject({
      "moss/owner-sub": "1001",
      "moss/owner-name": "Ada",
      "polen.dev/owner-sub": "1001",
      "polen.dev/owner-name": "Ada",
    });
    expect(await computers.ownerOf(name)).toEqual({ sub: "1001", email: "ada@northwind.example.com", name: "Ada" });

    const annotations = { ...set.metadata.annotations };
    for (const key of ["moss/owner-sub", "moss/owner-name", "polen.dev/owner-sub", "polen.dev/owner-name"]) {
      delete annotations[key];
    }
    set.metadata.annotations = annotations;
    expect(await computers.ownerOf(name)).toEqual({ sub: null, email: "ada@northwind.example.com", name: null });
    set.status = { readyReplicas: 1 };
    await computers.open({ ...ada, name: null });
    expect(set.metadata.annotations?.["moss/owner-sub"]).toBe("1001");
    expect(set.metadata.annotations?.["polen.dev/owner-sub"]).toBe("1001");
    expect(set.metadata.annotations?.["moss/owner-name"]).toBeUndefined();
    expect(set.metadata.annotations?.["polen.dev/owner-name"]).toBeUndefined();

    expect(await computers.ownerOf("moss-ffffffffffffffffffff")).toBeNull();
    cluster.sets.set("moss-unmanaged", {
      metadata: { name: "moss-unmanaged", annotations: { "moss/owner": "grace@northwind.example.com" } },
    });
    expect(await computers.ownerOf("moss-unmanaged")).toBeNull();
  });

  it("lists every computer it manages with its owner and the latest activity it knows", async () => {
    const { cluster, computers, name, now } = await setup();
    await computers.open(ada);
    cluster.sets.set("moss-unmanaged", {
      metadata: { name: "moss-unmanaged", annotations: { "moss/owner": "grace@northwind.example.com" } },
    });
    expect(await computers.list()).toEqual([
      {
        name,
        owner: { sub: "1001", email: "ada@northwind.example.com", name: "Ada" },
        lastActiveAt: new Date(now()).toISOString(),
      },
    ]);
  });

  it("gives each computer its own Drive key from a separate master, also to computers made before", async () => {
    const driveMaster = randomBytes(32);
    const { cluster, computers, name } = await setup(templateText, { driveMasterKey: driveMaster });
    await computers.open(ada);
    const created = cluster.secrets.get(`${name}-keys`) as Stored & { stringData: Record<string, string> };
    expect(created.stringData.POLEN_DRIVE_KEY).toBe(deriveDriveKey(driveMaster, name).toString("base64"));
    expect(created.stringData.POLEN_DRIVE_KEY).not.toBe(created.stringData.POLEN_IDENTITY_KEY);

    cluster.secrets.set(`${name}-keys`, {
      metadata: { name: `${name}-keys` },
      data: { POLEN_IDENTITY_KEY: "aWRlbnRpdHk=", POLEN_MASTER_KEY: "bWFzdGVy" },
    });
    (cluster.sets.get(name) as Stored).spec = { replicas: 0 };
    await computers.open(ada);
    const updated = cluster.secrets.get(`${name}-keys`) as Stored & { data: Record<string, string> };
    expect(Buffer.from(updated.data.POLEN_DRIVE_KEY ?? "", "base64").toString()).toBe(
      deriveDriveKey(driveMaster, name).toString("base64"),
    );
    expect(updated.data).toMatchObject({ POLEN_IDENTITY_KEY: "aWRlbnRpdHk=", POLEN_MASTER_KEY: "bWFzdGVy" });
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(1);
  });

  it("gives each computer its own org key next to its Drive key, and adds only what a computer lacks", async () => {
    const driveMaster = randomBytes(32);
    const orgMaster = randomBytes(32);
    const { cluster, computers, name } = await setup(templateText, {
      driveMasterKey: driveMaster,
      orgMasterKey: orgMaster,
    });
    await computers.open(ada);
    const created = cluster.secrets.get(`${name}-keys`) as Stored & { stringData: Record<string, string> };
    expect(created.stringData.POLEN_ORG_KEY).toBe(deriveOrgKey(orgMaster, name).toString("base64"));
    expect(created.stringData.POLEN_ORG_KEY).not.toBe(created.stringData.POLEN_DRIVE_KEY);

    const driveKey = Buffer.from(deriveDriveKey(driveMaster, name).toString("base64")).toString("base64");
    cluster.secrets.set(`${name}-keys`, {
      metadata: { name: `${name}-keys` },
      data: { POLEN_IDENTITY_KEY: "aWRlbnRpdHk=", POLEN_MASTER_KEY: "bWFzdGVy", POLEN_DRIVE_KEY: driveKey },
    });
    (cluster.sets.get(name) as Stored).spec = { replicas: 0 };
    await computers.open(ada);
    const updated = cluster.secrets.get(`${name}-keys`) as Stored & { data: Record<string, string> };
    expect(Buffer.from(updated.data.POLEN_ORG_KEY ?? "", "base64").toString()).toBe(
      deriveOrgKey(orgMaster, name).toString("base64"),
    );
    expect(updated.data).toMatchObject({ POLEN_IDENTITY_KEY: "aWRlbnRpdHk=", POLEN_DRIVE_KEY: driveKey });
  });

  it("answers ready once the pod is ready, and opens it only once when visits arrive together", async () => {
    const { cluster, computers, name } = await setup();
    const results = await Promise.all([computers.open(ada), computers.open(ada), computers.open(ada)]);
    expect(results.every((result) => result.state === "starting")).toBe(true);
    expect(cluster.calls.filter((call) => call === "POST /apis/apps/v1/namespaces/moss/statefulsets")).toHaveLength(1);
    expect(await computers.open(ada)).toEqual({ state: "starting", name });
    (cluster.sets.get(name) as Stored).status = { readyReplicas: 1 };
    const ready = await computers.open(ada);
    expect(ready.state).toBe("ready");
    expect(ready.state === "ready" ? ready.target.url.toString() : "").toBe(`http://${name}.moss.svc:4310/`);
  });

  it("stops a computer nobody used for the idle time and keeps the busy ones", async () => {
    const { cluster, computers, name, advance } = await setup();
    await computers.open(ada);
    (cluster.sets.get(name) as Stored).status = { readyReplicas: 1 };
    advance(20 * 60_000);
    computers.touch(name);
    await computers.sweep();
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(1);
    expect(cluster.sets.get(name)?.metadata.annotations?.[lastActiveAnnotation.legacy]).toBe(
      "2026-11-25T12:20:00.000Z",
    );
    expect(cluster.sets.get(name)?.metadata.annotations?.[lastActiveAnnotation.current]).toBe(
      "2026-11-25T12:20:00.000Z",
    );
    advance(31 * 60_000);
    await computers.sweep();
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(0);
  });

  it("saves the activity of a computer in use every two minutes, not at every sweep, and never loses the last one", async () => {
    const { cluster, computers, name, advance, now } = await setup();
    await computers.open(ada);
    (cluster.sets.get(name) as Stored).status = { readyReplicas: 1 };
    const saves = () => cluster.calls.filter((call) => call.startsWith("PATCH ") && call.endsWith(`/${name}`)).length;
    const before = saves();
    advance(60_000);
    computers.touch(name);
    const lastActivity = new Date(now()).toISOString();
    await computers.sweep();
    expect(saves()).toBe(before);
    advance(saveActivityEveryMs - 60_000);
    await computers.sweep();
    expect(saves()).toBe(before + 1);
    expect(cluster.sets.get(name)?.metadata.annotations?.[lastActiveAnnotation.current]).toBe(lastActivity);
    advance(60_000);
    await computers.sweep();
    expect(saves()).toBe(before + 1);
    expect(saveActivityEveryMs + 2 * 60_000).toBeLessThan(updateWhenIdleMs);
  });

  it("keeps managing a computer made before the Pólen names and writes both names on it", async () => {
    const { cluster, computers, name } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored & {
      spec: { replicas?: number; selector: unknown; template: { metadata: { labels: Record<string, string> } } };
    };
    set.metadata.annotations = Object.fromEntries(
      Object.entries(set.metadata.annotations ?? {}).filter(([key]) => !key.startsWith("polen.dev/")),
    );
    delete set.metadata.labels?.["polen.dev/computer"];
    delete set.spec.template.metadata.labels["polen.dev/computer"];
    set.spec.replicas = 0;
    set.status = { readyReplicas: 0 };

    expect(await computers.ownerOf(name)).toEqual({ sub: "1001", email: "ada@northwind.example.com", name: "Ada" });
    expect(await computers.list()).toHaveLength(1);

    await computers.open(ada);
    expect(set.spec.replicas).toBe(1);
    expect(set.spec.selector).toEqual({ matchLabels: { "moss/computer": name } });
    expect(set.spec.template.metadata.labels).toMatchObject({ "moss/computer": name, "polen.dev/computer": name });

    await computers.sweep();
    for (const key of ["owner", "owner-sub", "owner-name", "last-active", "template"]) {
      expect(set.metadata.annotations?.[`polen.dev/${key}`]).toBeDefined();
      expect(set.metadata.annotations?.[`polen.dev/${key}`]).toBe(set.metadata.annotations?.[`moss/${key}`]);
    }
  });

  it("copies the old annotations to the new names once, and then leaves the computer alone", async () => {
    const { cluster, computers, name } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    set.metadata.annotations = Object.fromEntries(
      Object.entries(set.metadata.annotations ?? {}).filter(([key]) => !key.startsWith("polen.dev/")),
    );
    await computers.sweep();
    for (const key of ["owner", "owner-sub", "owner-name", "last-active", "template"]) {
      expect(set.metadata.annotations?.[`polen.dev/${key}`]).toBe(set.metadata.annotations?.[`moss/${key}`]);
    }
    const before = cluster.calls.length;
    await computers.sweep();
    expect(cluster.calls.slice(before).filter((call) => call.startsWith("PATCH"))).toEqual([]);
  });

  it("manages a computer marked by the Pólen gateway name too", async () => {
    const { cluster, computers, name } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.metadata.labels = { ...set.metadata.labels, "app.kubernetes.io/managed-by": "polen-gateway" };
    expect(await computers.ownerOf(name)).toEqual({ sub: "1001", email: "ada@northwind.example.com", name: "Ada" });
    expect(await computers.list()).toHaveLength(1);
    set.metadata.labels = { ...set.metadata.labels, "app.kubernetes.io/managed-by": "someone-else" };
    expect(await computers.ownerOf(name)).toBeNull();
    expect(await computers.list()).toEqual([]);
  });

  it("trusts activity that only an older gateway wrote under the old name", async () => {
    const { cluster, computers, name, advance, now } = await setup();
    await computers.open(ada);
    advance(40 * 60_000);
    const set = cluster.sets.get(name) as Stored;
    set.metadata.annotations = {
      ...set.metadata.annotations,
      [lastActiveAnnotation.legacy]: new Date(now()).toISOString(),
    };
    await computers.sweep();
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(1);
  });

  it("follows the next task an older gateway wrote under the old name", async () => {
    const { cluster, computers, name, advance } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    computers.report(name, { nextRunAt: "2026-11-25T18:00:00Z", busy: false });
    await computers.sweep();
    set.metadata.annotations = { ...set.metadata.annotations, [nextTaskAnnotation.legacy]: "2026-11-25T12:30:00.000Z" };
    advance(31 * 60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
  });

  it("moves a computer to the current version when only one of the two template stamps is current", async () => {
    const { cluster, computers, name, advance } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    expect((await computers.version(name)).outdated).toBe(false);
    set.metadata.annotations = { ...set.metadata.annotations, [templateAnnotation.legacy]: "older-gateway" };
    expect((await computers.version(name)).outdated).toBe(true);
    advance(updateWhenIdleMs + 1);
    await computers.sweep();
    expect(set.metadata.annotations?.[templateAnnotation.legacy]).toBe(
      set.metadata.annotations?.[templateAnnotation.current],
    );
    expect((await computers.version(name)).outdated).toBe(false);
  });

  it("trusts activity another gateway saved", async () => {
    const { cluster, computers, name, advance, now } = await setup();
    await computers.open(ada);
    advance(40 * 60_000);
    const set = cluster.sets.get(name) as Stored;
    set.metadata.annotations = {
      ...set.metadata.annotations,
      [lastActiveAnnotation.current]: new Date(now()).toISOString(),
      [lastActiveAnnotation.legacy]: new Date(now()).toISOString(),
    };
    await computers.sweep();
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(1);
  });

  it("wakes a sleeping computer two minutes before its next task, once", async () => {
    const { cluster, computers, name, advance, now } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    computers.report(name, { nextRunAt: "2026-11-25T10:00:00-03:00", busy: false });
    await computers.sweep();
    expect(set.metadata.annotations?.[nextTaskAnnotation.legacy]).toBe("2026-11-25T13:00:00.000Z");
    expect(set.metadata.annotations?.[nextTaskAnnotation.current]).toBe("2026-11-25T13:00:00.000Z");
    advance(31 * 60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
    advance(26 * 60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
    advance(90_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
    expect(set.metadata.annotations?.[nextTaskAnnotation.legacy]).toBeUndefined();
    expect(set.metadata.annotations?.[nextTaskAnnotation.current]).toBeUndefined();
    expect(set.metadata.annotations?.[lastActiveAnnotation.current]).toBe(new Date(now()).toISOString());
    set.spec = { ...set.spec, replicas: 0 };
    advance(60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
  });

  it("keeps a computer up while a task or an answer runs, and forgets a task that is gone", async () => {
    const { cluster, computers, name, advance } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    computers.report(name, { nextRunAt: "2026-11-25T18:00:00Z", busy: false });
    await computers.sweep();
    advance(31 * 60_000);
    computers.report(name, { nextRunAt: null, busy: true });
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
    expect(set.metadata.annotations?.[nextTaskAnnotation.legacy]).toBeUndefined();
    expect(set.metadata.annotations?.[nextTaskAnnotation.current]).toBeUndefined();
    advance(31 * 60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
    advance(6 * 60 * 60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
  });

  it("waits for a task about to run before stopping, but not for one long overdue", async () => {
    const { cluster, computers, name, advance, now } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    advance(31 * 60_000);
    computers.report(name, { nextRunAt: new Date(now() + 60_000).toISOString(), busy: false });
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
    advance(15 * 60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
  });

  it("stops a blocked person's computer at the next sweep and never wakes it for a task", async () => {
    const { cluster, computers, name, access, advance, now } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    computers.report(name, { nextRunAt: new Date(now() + 60_000).toISOString(), busy: true });
    access.blocked.add(name);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
    expect(await computers.running(name)).toBeNull();
    advance(2 * 60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
    access.blocked.delete(name);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
  });

  it("refuses to open a blocked person's computer, new or stopped", async () => {
    const { cluster, computers, name, access } = await setup();
    access.blocked.add(name);
    expect(await computers.open(ada)).toEqual({ state: "failed", name });
    expect(cluster.calls.some((call) => call.startsWith("POST "))).toBe(false);
    access.blocked.delete(name);
    await computers.open(ada);
    (cluster.sets.get(name) as Stored).spec = { replicas: 0 };
    access.blocked.add(name);
    expect(await computers.open(ada)).toEqual({ state: "failed", name });
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(0);
  });

  it("neither wakes nor stops a computer while it cannot tell whether its person is blocked", async () => {
    const { cluster, computers, name, access, advance, now } = await setup();
    await computers.open(ada);
    const set = cluster.sets.get(name) as Stored;
    set.status = { readyReplicas: 1 };
    access.unreadable = true;
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
    set.spec = { ...set.spec, replicas: 0 };
    computers.report(name, { nextRunAt: new Date(now() + 60_000).toISOString(), busy: false });
    advance(60_000);
    await computers.sweep();
    expect(set.spec?.replicas).toBe(0);
    access.unreadable = false;
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
  });

  it("wakes a stopped computer on the next visit and keeps its keys", async () => {
    const { cluster, computers, name } = await setup();
    await computers.open(ada);
    const masterKey = (cluster.secrets.get(`${name}-keys`) as Stored & { stringData: Record<string, string> })
      .stringData.POLEN_MASTER_KEY;
    (cluster.sets.get(name) as Stored).spec = { replicas: 0 };
    expect(await computers.running(name)).toBeNull();
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(0);
    expect(await computers.open(ada)).toEqual({ state: "starting", name });
    expect(cluster.sets.get(name)?.spec?.replicas).toBe(1);
    cluster.sets.delete(name);
    await computers.open(ada);
    expect(
      (cluster.secrets.get(`${name}-keys`) as Stored & { stringData: Record<string, string> }).stringData
        .POLEN_MASTER_KEY,
    ).toBe(masterKey);
  });

  it("gives a sleeping computer the current template when it wakes, and leaves a running one alone", async () => {
    const first = await setup();
    await first.computers.open(ada);
    const set = first.cluster.sets.get(first.name) as Stored & { spec: Record<string, unknown> };
    expect(set.metadata.annotations?.["moss/template"]).toMatch(/^[a-f0-9]{32}$/);

    const upgraded = templateText.replace("moss-computer:1.0.0", "moss-computer:1.1.0");
    const fresh = () => {
      const computers = new KubernetesComputers({
        api: new KubernetesApi({ transport: httpTransport(first.cluster.base), namespace: "moss" }),
        issuer,
        template: parseComputerTemplate(upgraded),
        identityMasterKey: master,
        port: 4310,
        idleSeconds: 1800,
        sweep: false,
      });
      cleanups.push(() => computers.close());
      return computers;
    };
    const templatePatches = () =>
      first.cluster.calls.filter((call) => call === `PATCH /apis/apps/v1/namespaces/moss/statefulsets/${first.name}`)
        .length;

    set.status = { readyReplicas: 1 };
    expect((await fresh().open(ada)).state).toBe("ready");
    expect(JSON.stringify(set.spec.template)).toContain("moss-computer:1.0.0");

    set.spec = { ...set.spec, replicas: 0 };
    set.status = { readyReplicas: 0 };
    expect(await fresh().open(ada)).toEqual({ state: "starting", name: first.name });
    expect(JSON.stringify(set.spec.template)).toContain("moss-computer:1.1.0");
    expect(set.spec.replicas).toBe(1);
    const afterUpgrade = templatePatches();

    set.spec = { ...set.spec, replicas: 0 };
    await fresh().open(ada);
    expect(templatePatches()).toBe(afterUpgrade + 1);
  });

  it("moves a running computer to the current version on request, or after 5 minutes with nothing running", async () => {
    const first = await setup();
    await first.computers.open(ada);
    const set = first.cluster.sets.get(first.name) as Stored & { spec: Record<string, unknown> };
    set.status = { readyReplicas: 1 };
    expect((await first.computers.version(first.name)).outdated).toBe(false);
    expect(await first.computers.update(first.name)).toBe(false);

    let clock = first.now();
    const upgraded = new KubernetesComputers({
      api: new KubernetesApi({ transport: httpTransport(first.cluster.base), namespace: "moss" }),
      issuer,
      template: parseComputerTemplate(templateText.replace("moss-computer:1.0.0", "moss-computer:1.1.0")),
      identityMasterKey: master,
      port: 4310,
      idleSeconds: 1800,
      now: () => clock,
      log: () => undefined,
      sweep: false,
    });
    cleanups.push(() => upgraded.close());
    expect((await upgraded.version(first.name)).outdated).toBe(true);

    upgraded.touch(first.name);
    clock += updateWhenIdleMs - 60_000;
    await upgraded.sweep();
    expect(JSON.stringify(set.spec.template)).toContain("moss-computer:1.0.0");
    clock += 2 * 60_000;
    await upgraded.sweep();
    expect(JSON.stringify(set.spec.template)).toContain("moss-computer:1.1.0");
    expect(set.spec.replicas).toBe(1);
    expect((await upgraded.version(first.name)).outdated).toBe(false);

    set.spec.template = {};
    set.metadata.annotations = { ...set.metadata.annotations, "moss/template": "old" };
    set.status = { readyReplicas: 1 };
    expect(await upgraded.update(first.name)).toBe(true);
    expect(JSON.stringify(set.spec.template)).toContain("moss-computer:1.1.0");
    expect(await upgraded.update(first.name)).toBe(false);

    set.metadata.annotations = { ...set.metadata.annotations, "moss/template": "old" };
    set.spec = { ...set.spec, replicas: 0 };
    expect((await upgraded.version(first.name)).outdated).toBe(false);
    expect(await upgraded.update(first.name)).toBe(false);
  });

  it("restarts a few outdated computers at a time, so an upgrade does not start them all in the same minute", async () => {
    const people = Array.from({ length: 5 }, (_, index) => ({
      sub: `northwind-${index}`,
      email: `person${index}@northwind.example.com`,
      name: `Person ${index}`,
    }));
    const { cluster, computers, advance, now } = await setup();
    for (const person of people) await computers.open(person);
    for (const set of cluster.sets.values()) set.status = { readyReplicas: 1 };
    const upgraded = new KubernetesComputers({
      api: new KubernetesApi({ transport: httpTransport(cluster.base), namespace: "moss" }),
      issuer,
      template: parseComputerTemplate(templateText.replace(":1.0.0", ":2.0.0")),
      identityMasterKey: master,
      port: 4310,
      idleSeconds: 30 * 60,
      now,
      log: () => undefined,
      sweep: false,
    });
    cleanups.push(() => upgraded.close());
    const updated = () =>
      [...cluster.sets.values()].filter((set) => JSON.stringify(set.spec).includes(":2.0.0")).length;
    advance(updateWhenIdleMs + 1);
    const counts: number[] = [];
    for (let sweep = 0; sweep < 3; sweep += 1) {
      await upgraded.sweep();
      counts.push(updated());
    }
    expect(counts).toEqual([restartsPerSweep, restartsPerSweep * 2, 5]);
  });

  it("leaves an outdated computer alone while a task is about to run", async () => {
    const first = await setup();
    await first.computers.open(ada);
    const set = first.cluster.sets.get(first.name) as Stored & { spec: Record<string, unknown> };
    set.status = { readyReplicas: 1 };
    let clock = first.now();
    const upgraded = new KubernetesComputers({
      api: new KubernetesApi({ transport: httpTransport(first.cluster.base), namespace: "moss" }),
      issuer,
      template: parseComputerTemplate(templateText.replace("moss-computer:1.0.0", "moss-computer:1.1.0")),
      identityMasterKey: master,
      port: 4310,
      idleSeconds: 1800,
      now: () => clock,
      log: () => undefined,
      sweep: false,
    });
    cleanups.push(() => upgraded.close());
    clock += 10 * 60_000;
    upgraded.report(first.name, { nextRunAt: new Date(clock + 60_000).toISOString(), busy: false });
    await upgraded.sweep();
    expect(JSON.stringify(set.spec.template)).toContain("moss-computer:1.0.0");
  });

  it("reports a failure when the cluster refuses", async () => {
    const computers = new KubernetesComputers({
      api: new KubernetesApi({ transport: async () => ({ status: 403, body: {} }), namespace: "moss" }),
      issuer,
      template: parseComputerTemplate(templateText),
      identityMasterKey: master,
      port: 4310,
      idleSeconds: 1800,
      sweep: false,
    });
    expect((await computers.open(ada)).state).toBe("failed");
  });
});

const agentTemplateText = templateText
  .replace(
    `          envFrom:
            - secretRef:
                name: __POLEN_SECRET__
`,
    `          envFrom:
            - secretRef:
                name: __POLEN_SECRET__
        - name: workbench
          image: registry.example.com/moss-workbench:1.0.0
`,
  )
  .replace(
    `            storage: 10Gi
`,
    `            storage: 10Gi
    - metadata:
        name: work
      spec:
        accessModes: [ReadWriteOnce]
        resources:
          requests:
            storage: 20Gi
`,
  );

const helpdesk = { sub: "agent:helpdesk_agent_01", email: "help-desk@agents.northwind.example.com", name: "Help Desk" };
const agentChoices = parseComputerChoices(
  JSON.stringify({
    agentImages: { requests: "registry.example.com/northwind/polen-agent-requests:1.0.0" },
    networkProfiles: ["reports-db"],
    maxDiskGi: 200,
  }),
);
const requestsSpec = { imageKey: "requests", diskGi: 80, networkProfile: "reports-db" };

type PodSpec = {
  metadata: { labels: Record<string, string> };
  spec: { containers: { name: string; image: string }[] };
};

describe("computers named with a resource prefix on Kubernetes", () => {
  it("names the cluster objects with the prefix and keeps the computer's identity and keys", async () => {
    const { cluster, computers, name } = await setup(templateText, { resourcePrefix: "polen-" });
    const resource = `polen-${name.slice("moss-".length)}`;
    expect(name.startsWith("moss-")).toBe(true);
    expect(await computers.open(ada)).toEqual({ state: "starting", name });
    expect(cluster.sets.has(name)).toBe(false);
    const set = cluster.sets.get(resource) as Stored & { spec: Record<string, unknown> };
    expect(set.metadata).toMatchObject({ name: resource, labels: { "moss/computer": resource } });
    expect(set.spec).toMatchObject({ serviceName: resource, selector: { matchLabels: { "moss/computer": resource } } });
    const container = JSON.stringify(set.spec.template);
    expect(container).toContain(`"value":"${name}"`);
    expect(container).toContain(`"name":"${resource}-keys"`);
    expect(cluster.services.get(resource)?.spec).toMatchObject({ selector: { "moss/computer": resource } });
    const secret = cluster.secrets.get(`${resource}-keys`) as Stored & { stringData: Record<string, string> };
    expect(secret.stringData.POLEN_IDENTITY_KEY).toBe(deriveComputerKey(master, name).toString("base64"));
  });

  it("reaches, lists, owns and stops the prefixed computer under the person's computer name", async () => {
    const { cluster, computers, name, advance } = await setup(templateText, { resourcePrefix: "polen-" });
    const resource = `polen-${name.slice("moss-".length)}`;
    await computers.open(ada);
    (cluster.sets.get(resource) as Stored).status = { readyReplicas: 1 };
    const opened = await computers.open(ada);
    expect(opened).toMatchObject({ state: "ready", target: { name } });
    expect(opened.state === "ready" ? opened.target.url.host : null).toBe(`${resource}.moss.svc:4310`);
    expect((await computers.running(name))?.name).toBe(name);
    expect(await computers.ownerOf(name)).toMatchObject({ email: "ada@northwind.example.com" });
    expect((await computers.list()).map((listing) => listing.name)).toEqual([name]);
    advance(31 * 60_000);
    await computers.sweep();
    expect(cluster.sets.get(resource)?.spec?.replicas).toBe(0);
    expect(await computers.open(ada)).toEqual({ state: "starting", name });
    expect(cluster.sets.get(resource)?.spec?.replicas).toBe(1);
    expect(cluster.sets.size).toBe(1);
  });

  it("renders exactly the unprefixed computer when the prefix is the computer name's own", () => {
    const template = parseComputerTemplate(templateText);
    const name = computerNameFor(issuer, ada);
    const plain = renderComputer(template, { computer: name, owner: ada.email });
    const same = renderComputer(template, {
      computer: name,
      resource: computerResourceNames("moss-").resource(name),
      owner: ada.email,
    });
    expect(same).toEqual(plain);
    expect(computerResourceNames(null).resource(name)).toBe(name);
  });

  it("maps names both ways and leaves names without the computer prefix alone", () => {
    const names = computerResourceNames("polen-");
    expect(names.resource("moss-0123456789abcdef0123")).toBe("polen-0123456789abcdef0123");
    expect(names.computer("polen-0123456789abcdef0123")).toBe("moss-0123456789abcdef0123");
    expect(names.resource("static-box")).toBe("static-box");
    expect(names.computer("static-box")).toBe("static-box");
    expect(() => computerResourceNames("Polen")).toThrow();
  });
});

describe("a company agent's own computer on Kubernetes", () => {
  const podOf = (set: Stored) => (set.spec as unknown as { template: PodSpec }).template;
  const imageOf = (set: Stored, name: string) =>
    podOf(set).spec.containers.find((container) => container.name === name)?.image;
  const claimSize = (set: Stored, name: string) =>
    (
      set.spec as unknown as {
        volumeClaimTemplates: { metadata: { name: string }; spec: { resources: { requests: { storage: string } } } }[];
      }
    ).volumeClaimTemplates.find((claim) => claim.metadata.name === name)?.spec.resources.requests.storage;

  it("starts with the chosen workbench image, a bigger work disk and the network profile label", async () => {
    const { cluster, computers } = await setup(agentTemplateText, { choices: agentChoices });
    const name = computers.nameFor(helpdesk);
    expect(await computers.open(helpdesk, requestsSpec)).toEqual({ state: "starting", name });
    const set = cluster.sets.get(name) as Stored;
    expect(imageOf(set, "workbench")).toBe("registry.example.com/northwind/polen-agent-requests:1.0.0");
    expect(imageOf(set, "engine")).toBe("registry.example.com/moss-computer:1.0.0");
    expect(podOf(set).metadata.labels["polen.dev/network-profile"]).toBe("reports-db");
    expect(claimSize(set, "work")).toBe("80Gi");
    expect(claimSize(set, "home")).toBe("10Gi");
    expect(JSON.parse(set.metadata.annotations?.["polen.dev/computer-spec"] ?? "{}")).toEqual(requestsSpec);
  });

  it("keeps people on the default computer whatever spec arrives", async () => {
    const { cluster, computers, name } = await setup(agentTemplateText, { choices: agentChoices });
    await computers.open(ada, requestsSpec);
    const set = cluster.sets.get(name) as Stored;
    expect(imageOf(set, "workbench")).toBe("registry.example.com/moss-workbench:1.0.0");
    expect(podOf(set).metadata.labels).not.toHaveProperty("polen.dev/network-profile");
    expect(claimSize(set, "work")).toBe("20Gi");
    expect(set.metadata.annotations).not.toHaveProperty("polen.dev/computer-spec");
  });

  it("ignores keys outside the lists and never makes the disk smaller than the template's", async () => {
    const { cluster, computers } = await setup(agentTemplateText, { choices: agentChoices });
    const name = computers.nameFor(helpdesk);
    await computers.open(helpdesk, { imageKey: "constructor", diskGi: 5, networkProfile: "everything" });
    const set = cluster.sets.get(name) as Stored;
    expect(imageOf(set, "workbench")).toBe("registry.example.com/moss-workbench:1.0.0");
    expect(podOf(set).metadata.labels).not.toHaveProperty("polen.dev/network-profile");
    expect(claimSize(set, "work")).toBe("20Gi");
  });

  it("applies a new spec when the computer wakes, grows the disk in place and goes back to default", async () => {
    const lines: string[] = [];
    const { cluster, computers } = await setup(agentTemplateText, {
      choices: agentChoices,
      log: (line) => lines.push(line),
    });
    const name = computers.nameFor(helpdesk);
    await computers.open(helpdesk);
    const set = cluster.sets.get(name) as Stored;
    cluster.claims.set(`work-${name}-0`, {
      metadata: { name: `work-${name}-0` },
      spec: { resources: { requests: { storage: "20Gi" } } } as Stored["spec"],
    });
    expect(imageOf(set, "workbench")).toBe("registry.example.com/moss-workbench:1.0.0");

    set.spec = { ...set.spec, replicas: 0 };
    expect(await computers.open(helpdesk, requestsSpec)).toEqual({ state: "starting", name });
    expect(imageOf(set, "workbench")).toBe("registry.example.com/northwind/polen-agent-requests:1.0.0");
    expect(podOf(set).metadata.labels["polen.dev/network-profile"]).toBe("reports-db");
    expect(cluster.claims.get(`work-${name}-0`)?.spec).toEqual({ resources: { requests: { storage: "80Gi" } } });
    expect(lines).toContain(`polen-gateway: the work disk of ${name} grows to 80Gi`);

    set.status = { readyReplicas: 1 };
    cluster.pods.set(`${name}-0`, {
      metadata: { name: `${name}-0`, labels: { app: "moss-computer", "polen.dev/network-profile": "reports-db" } },
    });
    expect((await computers.open(helpdesk, { ...requestsSpec, diskGi: 120, networkProfile: null })).state).toBe(
      "ready",
    );
    expect(cluster.claims.get(`work-${name}-0`)?.spec).toEqual({ resources: { requests: { storage: "120Gi" } } });
    expect(imageOf(set, "workbench")).toBe("registry.example.com/northwind/polen-agent-requests:1.0.0");
    expect(cluster.pods.get(`${name}-0`)?.metadata.labels).toEqual({ app: "moss-computer" });
    await computers.open(helpdesk, { ...requestsSpec, diskGi: 120 });
    expect(cluster.pods.get(`${name}-0`)?.metadata.labels).toEqual({
      app: "moss-computer",
      "polen.dev/network-profile": "reports-db",
    });

    set.spec = { ...set.spec, replicas: 0 };
    await computers.open(helpdesk);
    expect(imageOf(set, "workbench")).toBe("registry.example.com/moss-workbench:1.0.0");
    expect(podOf(set).metadata.labels).not.toHaveProperty("polen.dev/network-profile");
    expect(set.metadata.annotations).not.toHaveProperty("polen.dev/computer-spec");
    expect(cluster.claims.get(`work-${name}-0`)?.spec).toEqual({ resources: { requests: { storage: "120Gi" } } });
  });

  it("wakes a sleeping agent for a task with the spec it last had", async () => {
    const { cluster, computers, advance, now } = await setup(agentTemplateText, { choices: agentChoices });
    const name = computers.nameFor(helpdesk);
    await computers.open(helpdesk, requestsSpec);
    const set = cluster.sets.get(name) as Stored;
    set.spec = { ...set.spec, replicas: 0 };
    (set.spec as Record<string, unknown>).template = {};
    set.metadata.annotations = { ...set.metadata.annotations, "moss/template": "stale" };
    advance(60_000);
    computers.report(name, { nextRunAt: new Date(now() + 60_000).toISOString(), busy: false });
    await computers.sweep();
    expect(set.spec?.replicas).toBe(1);
    expect(imageOf(set, "workbench")).toBe("registry.example.com/northwind/polen-agent-requests:1.0.0");
  });
});

describe("computer template", () => {
  it("needs exactly one stateful set and one service", () => {
    expect(() => parseComputerTemplate("apiVersion: v1\nkind: Service\nmetadata: {}\nspec: {}\n")).toThrow(
      TemplateError,
    );
    expect(() => parseComputerTemplate(": not yaml : [")).toThrow(TemplateError);
  });

  it("keeps a value with YAML characters as one plain string", () => {
    const rendered = renderComputer(parseComputerTemplate(templateText), {
      computer: "moss-test",
      owner: "ada@northwind.example.com\nkind: Pod",
    });
    const metadata = rendered.statefulSet.metadata as { annotations: Record<string, string> };
    expect(metadata.annotations["moss/owner"]).toBe("ada@northwind.example.com\nkind: Pod");
    expect(rendered.statefulSet.kind).toBe("StatefulSet");
  });
});
