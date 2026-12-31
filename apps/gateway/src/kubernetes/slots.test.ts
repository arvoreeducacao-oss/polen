import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveComputerKey } from "@polen/identity";
import { deriveSlotKey, slotNonceHeader, slotProof, slotProofHeader } from "@polen/identity/handover";
import type { SlotName, SlotState } from "@polen/shared/handover";
import { computerNameFor } from "../computers.ts";
import { KubernetesApi, type KubernetesRequest } from "./client.ts";
import { KubernetesComputers, readyCacheMs, readyRenewBehindMs, updateWhenIdleMs } from "./computers.ts";
import { betweenHandoversMs, changeShownMs, retryFailedHandoverMs } from "./slots.ts";
import { parseComputerTemplate } from "./template.ts";

const issuer = "https://accounts.google.com";
const master = randomBytes(32);
const ada = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const name = computerNameFor(issuer, ada);
const minute = 60_000;

const templateText = (version: string, extra = "") => `
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: anything
spec:
  template:
    metadata: {}
    spec:
      containers:
        - name: engine
          image: registry.example.com/computer:${version}
          args: ["node", "door.ts"]
          env:
            - { name: POLEN_SLOT, value: a }
            - { name: POLEN_PEER_PORT, value: "4320" }
            - { name: POLEN_OWNER, value: __POLEN_OWNER__ }${extra}
          ports: [{ name: http, containerPort: 4310 }]
        - name: engine-b
          image: registry.example.com/computer:${version}
          args: ["node", "door.ts"]
          env:
            - { name: POLEN_SLOT, value: b }
            - { name: POLEN_PEER_PORT, value: "4310" }
            - { name: POLEN_OWNER, value: __POLEN_OWNER__ }${extra}
          ports: [{ name: http-b, containerPort: 4320 }]
        - name: workbench
          image: registry.example.com/workbench:${version}
      volumes:
        - name: engine-tmp
        - name: engine-b-tmp
---
apiVersion: v1
kind: Service
metadata:
  name: anything
spec:
  publishNotReadyAddresses: true
  ports:
    - { name: http, port: 4310, targetPort: http }
    - { name: http-b, port: 4320, targetPort: http-b }
`;

type Json = Record<string, unknown>;
type Container = { name: string; image?: string; args?: string[]; env?: { name: string }[] };
type Resource = {
  metadata: { name: string; annotations?: Record<string, string>; labels?: Record<string, string> };
  spec: { replicas?: number; template?: unknown; containers?: Container[]; volumes?: { name: string }[] } & Json;
  status?: { readyReplicas: number };
};

function cluster() {
  const stores: Record<string, Map<string, Resource>> = {
    statefulsets: new Map(),
    services: new Map(),
    secrets: new Map(),
    pods: new Map(),
  };
  let clock = Date.parse("2026-11-25T12:00:00Z");
  const slots: Record<SlotName, SlotState | null> = { a: null, b: null };
  const orders: string[] = [];
  const key = deriveSlotKey(deriveComputerKey(master, name));
  const liar = { on: false };
  const slow: { cluster: Promise<void> | null; slot: SlotName | null } = { cluster: null, slot: null };

  const startPod = () => {
    const set = stores.statefulsets?.get(name);
    if (!set) return;
    const template = structuredClone(set.spec.template) as { spec: { containers: Container[] } };
    stores.pods?.set(`${name}-0`, { metadata: { name: `${name}-0` }, spec: template.spec });
    slots.a = state("a", "active", "a");
    slots.b = template.spec.containers.some((container) => container.name === "engine-b")
      ? state("b", "relaying", "a")
      : null;
  };

  const state = (slot: SlotName, phase: SlotState["phase"], owner: SlotName, failure: string | null = null) => ({
    slot,
    phase,
    owner,
    waitingFor: [],
    failure,
    startedAt: new Date(clock).toISOString(),
    since: new Date(clock).toISOString(),
  });

  const transport = async ({ method, path, body, patch }: KubernetesRequest) => {
    await slow.cluster;
    const match = /\/(statefulsets|services|secrets|pods)(?:\/([^/?]+))?(\/scale)?(?:\?.*)?$/.exec(path);
    const store = stores[match?.[1] ?? ""];
    const wanted = match?.[2];
    if (!store) return { status: 404, body: null };
    if (method === "GET" && !wanted) return { status: 200, body: { items: [...store.values()] } };
    if (method === "POST") {
      const made = structuredClone(body) as Resource;
      store.set(made.metadata.name, { ...made, spec: made.spec ?? {} });
      return { status: 201, body: made };
    }
    const existing = wanted ? store.get(wanted) : undefined;
    if (!existing) return { status: 404, body: null };
    if (method === "PATCH" && patch === "json") {
      for (const { path: pointer, value } of body as { path: string; value: unknown }[]) {
        if (pointer === "/spec/template") {
          existing.spec.template = value;
          startPod();
        } else {
          const annotation = pointer.slice("/metadata/annotations/".length).replaceAll("~1", "/");
          existing.metadata.annotations = { ...existing.metadata.annotations, [annotation]: String(value) };
        }
      }
    } else if (method === "PATCH") {
      const change = body as { metadata?: { annotations?: Record<string, string | null> }; spec?: Json };
      const annotations = { ...existing.metadata.annotations, ...change.metadata?.annotations };
      existing.metadata.annotations = Object.fromEntries(
        Object.entries(annotations).filter((entry): entry is [string, string] => entry[1] !== null),
      );
      if (patch === "strategic") {
        for (const container of (change.spec?.containers ?? []) as Container[]) {
          const target = existing.spec.containers?.find((candidate) => candidate.name === container.name);
          if (target) target.image = container.image;
          orders.push(`image ${container.name} ${container.image?.split(":")[1]}`);
        }
      } else Object.assign(existing.spec, change.spec);
    }
    return { status: 200, body: existing };
  };

  const send = (async (input: URL, init: RequestInit) => {
    const slot: SlotName = input.port === "4310" ? "a" : "b";
    if (slow.slot === slot) await new Promise(() => undefined);
    const current = slots[slot];
    if (!current) throw new TypeError("fetch failed");
    if (init.method === "POST") orders.push(`take over ${slot}`);
    const body = JSON.stringify(current);
    const nonce = new Headers(init.headers).get(slotNonceHeader) ?? "";
    const proof = slotProof({ key: liar.on ? randomBytes(32) : key, nonce, status: 200, body });
    return new Response(body, { headers: { [slotProofHeader]: proof } });
  }) as typeof fetch;

  const gateway = (version: string, options: { extra?: string; handsOver?: (email: string) => boolean } = {}) =>
    new KubernetesComputers({
      api: new KubernetesApi({ transport, namespace: "moss" }),
      issuer,
      template: parseComputerTemplate(templateText(version, options.extra)),
      identityMasterKey: master,
      port: 4310,
      idleSeconds: 30 * 60,
      now: () => clock,
      log: () => undefined,
      fetch: send,
      sweep: false,
      ...(options.handsOver ? { handsOver: options.handsOver } : {}),
    });

  return {
    stores,
    slots,
    orders,
    liar,
    slow,
    state,
    startPod,
    gateway,
    advance: (ms: number) => {
      clock += ms;
    },
    imageOf: (container: string) =>
      stores.pods?.get(`${name}-0`)?.spec.containers?.find((candidate) => candidate.name === container)?.image,
  };
}

async function opened() {
  const world = cluster();
  await world.gateway("1").open(ada);
  world.startPod();
  world.advance(betweenHandoversMs + minute);
  return world;
}

describe("moving a running computer to the current version in place", () => {
  it("changes the free slot, waits for it to start again, and only then asks it to take over", async () => {
    const world = await opened();
    const next = world.gateway("2");
    next.touch(name);
    await next.sweep();
    expect(world.orders).toEqual(["image engine-b 2"]);
    expect(world.imageOf("engine")).toContain(":1");

    await next.sweep();
    expect(world.orders).toEqual(["image engine-b 2"]);

    world.advance(minute);
    world.slots.b = world.state("b", "relaying", "a");
    next.touch(name);
    await next.sweep();
    expect(world.orders).toEqual(["image engine-b 2", "take over b"]);

    world.slots.a = world.state("a", "relaying", "b");
    world.slots.b = world.state("b", "active", "b");
    world.advance(minute);
    next.touch(name);
    await next.sweep();
    expect(world.orders).toHaveLength(2);
    expect(await next.open(ada)).toMatchObject({
      state: "ready",
      target: { url: expect.objectContaining({ port: "4320" }) },
    });
  });

  it.each([
    { from: "the version before it", versions: ["2", "3"], back: "2" },
    { from: "the version the computer started with", versions: ["2"], back: "1" },
  ])("goes back to $from when that one is still in the free slot", async ({ versions, back }) => {
    const world = await opened();
    let inUse: SlotName = "a";
    for (const version of versions) {
      const next = world.gateway(version);
      next.touch(name);
      await next.sweep();
      world.advance(minute);
      const left: SlotName = inUse;
      inUse = left === "a" ? "b" : "a";
      world.slots[inUse] = world.state(inUse, "active", inUse);
      world.slots[left] = { ...world.state(left, "relaying", inUse), startedAt: world.slots[left]?.startedAt ?? "" };
      world.advance(betweenHandoversMs + minute);
    }
    world.orders.length = 0;
    const previous = world.gateway(back);
    previous.touch(name);
    await previous.sweep();
    expect(world.orders).toEqual([`take over ${inUse === "a" ? "b" : "a"}`]);
  });

  it("never shows the update button for a change it makes alone", async () => {
    const world = await opened();
    expect((await world.gateway("2").version(name)).outdated).toBe(false);
    expect(
      (await world.gateway("1", { extra: "\n            - { name: NEW, value: x }" }).version(name)).outdated,
    ).toBe(true);
  });

  it("says a new version is taking over only while it really is", async () => {
    const world = await opened();
    const gateway = world.gateway("2");
    expect(await gateway.version(name)).toEqual({ outdated: false, inPlace: true });
    expect(await gateway.changing(name)).toBe(false);

    world.slots.b = world.state("b", "relaying", "a");
    expect(await gateway.changing(name)).toBe(true);
    world.slots.b = world.state("b", "waiting", "a");
    expect(await gateway.changing(name)).toBe(true);
    world.slots.b = { ...world.state("b", "waiting", "a"), waitingFor: ["answer"] };
    expect(await gateway.changing(name)).toBe(false);
    world.slots.b = world.state("b", "relaying", "a", "engine_open_failed");
    expect(await gateway.changing(name)).toBe(false);

    world.slots.a = world.state("a", "yielded", "a");
    world.slots.b = world.state("b", "taking", "a");
    expect(await gateway.changing(name)).toBe(true);

    world.slots.a = world.state("a", "relaying", "b");
    world.advance(1_000);
    world.slots.b = world.state("b", "active", "b");
    expect(await gateway.changing(name)).toBe(false);
  });

  it("does not take a slot that started with the computer, or one that never takes over, for a new version", async () => {
    const world = await opened();
    const gateway = world.gateway("2");
    world.slots.a = world.state("a", "active", "a");
    world.advance(minute);
    world.slots.b = world.state("b", "relaying", "a");
    expect(await gateway.changing(name)).toBe(false);

    world.advance(betweenHandoversMs);
    world.slots.b = world.state("b", "relaying", "a");
    expect(await gateway.changing(name)).toBe(true);
    world.advance(changeShownMs);
    expect(await gateway.changing(name)).toBe(false);
  });

  it("leaves ten minutes between one change and the next", async () => {
    const world = await opened();
    world.slots.a = world.state("a", "active", "a");
    const next = world.gateway("2");
    next.touch(name);
    await next.sweep();
    expect(world.orders).toEqual([]);
    world.advance(betweenHandoversMs);
    await next.sweep();
    expect(world.orders).toEqual(["image engine-b 2"]);
  });

  it("tries again later when the new version did not open", async () => {
    const world = await opened();
    const next = world.gateway("2");
    next.touch(name);
    await next.sweep();
    world.advance(minute);
    world.slots.b = world.state("b", "relaying", "a", "engine_open_failed");
    await next.sweep();
    await next.sweep();
    expect(world.orders).toEqual(["image engine-b 2"]);
    world.advance(retryFailedHandoverMs);
    next.touch(name);
    await next.sweep();
    expect(world.orders).toEqual(["image engine-b 2", "take over b"]);
  });

  it("restarts the whole computer when idle if its workbench is too old", async () => {
    const world = await opened();
    const next = world.gateway("2");
    next.touch(name);
    await next.sweep();
    world.advance(minute);
    world.slots.b = world.state("b", "relaying", "a", "workbench_outdated");
    await next.sweep();
    expect((await next.version(name)).outdated).toBe(true);
    world.advance(updateWhenIdleMs);
    await next.sweep();
    expect(world.imageOf("workbench")).toContain(":2");
    expect((await next.version(name)).outdated).toBe(false);
  });

  it("restarts the whole computer when idle if more than the image changed", async () => {
    const world = await opened();
    const next = world.gateway("2", { extra: "\n            - { name: NEW, value: x }" });
    next.touch(name);
    await next.sweep();
    expect(world.imageOf("engine")).toContain(":1");
    world.advance(updateWhenIdleMs);
    await next.sweep();
    expect(world.orders).toEqual([]);
    expect(world.imageOf("engine")).toContain(":2");
  });

  it("says the computer is starting until an engine answers, and trusts only a signed answer", async () => {
    const world = await opened();
    world.slots.a = world.state("a", "starting", "a");
    expect(await world.gateway("1").open(ada)).toMatchObject({ state: "starting" });
    world.slots.a = world.state("a", "active", "a");
    world.liar.on = true;
    expect(await world.gateway("1").open(ada)).toMatchObject({ state: "starting" });
    world.liar.on = false;
    expect(await world.gateway("1").open(ada)).toMatchObject({ state: "ready" });
  });

  it("finds the engine in use without waiting for the other slot to answer", async () => {
    const world = await opened();
    world.slow.slot = "b";
    expect(await world.gateway("1").open(ada)).toMatchObject({
      state: "ready",
      target: { url: expect.objectContaining({ port: "4310" }) },
    });
  });

  it("answers at once from what it knew while it asks a slow cluster again, for half a minute", async () => {
    const world = await opened();
    const gateway = world.gateway("1");
    await gateway.open(ada);
    let answer = () => undefined as void;
    world.slow.cluster = new Promise((resolve) => (answer = resolve));
    world.advance(readyCacheMs + 1);
    const waits = gateway.open(ada);
    expect(await gateway.open(ada, undefined, { renewBehind: true })).toMatchObject({ state: "ready" });
    expect(await Promise.race([waits, Promise.resolve("waiting")])).toBe("waiting");
    answer();
    expect(await waits).toMatchObject({ state: "ready" });

    world.slow.cluster = new Promise((resolve) => (answer = resolve));
    world.advance(readyCacheMs + readyRenewBehindMs + 1);
    const late = gateway.open(ada, undefined, { renewBehind: true });
    expect(await Promise.race([late, Promise.resolve("waiting")])).toBe("waiting");
    answer();
    await late;
  });

  it("forgets what it knew as soon as the cluster says otherwise, or a request does not get through", async () => {
    const world = await opened();
    const gateway = world.gateway("1");
    await gateway.open(ada);
    world.slots.a = null;
    world.slots.b = null;
    world.advance(readyCacheMs + 1);
    expect(await gateway.open(ada, undefined, { renewBehind: true })).toMatchObject({ state: "ready" });
    await gateway.open(ada);
    expect(await gateway.open(ada, undefined, { renewBehind: true })).toMatchObject({ state: "starting" });

    world.slots.a = world.state("a", "active", "a");
    expect(await gateway.open(ada)).toMatchObject({ state: "ready" });
    world.slots.a = null;
    gateway.lost(name);
    expect(await gateway.open(ada, undefined, { renewBehind: true })).toMatchObject({ state: "starting" });
  });

  it("gives the slots only to the people on the list", async () => {
    const world = cluster();
    await world.gateway("1", { handsOver: () => false }).open(ada);
    world.startPod();
    const spec = world.stores.pods?.get(`${name}-0`)?.spec;
    expect(spec?.containers?.map((container) => container.name)).toEqual(["engine", "workbench"]);
    expect(spec?.containers?.[0]?.args).toBeUndefined();
    expect(spec?.containers?.[0]?.env?.map((variable) => variable.name)).toEqual(["POLEN_OWNER"]);
    expect(spec?.volumes?.map((volume) => volume.name)).toEqual(["engine-tmp"]);
    const set = world.stores.statefulsets?.get(name);
    if (set) set.status = { readyReplicas: 1 };
    expect(await world.gateway("1", { handsOver: () => false }).open(ada)).toMatchObject({ state: "ready" });
  });

  it("opens the second port on a service made before the slots", async () => {
    const world = await opened();
    const service = world.stores.services?.get(name);
    if (service) service.spec = { ports: [{ name: "http", port: 4310 }] };
    const set = world.stores.statefulsets?.get(name);
    if (set) set.spec.replicas = 0;
    await world.gateway("1").open(ada);
    expect(world.stores.services?.get(name)?.spec).toMatchObject({
      publishNotReadyAddresses: true,
      ports: [{ port: 4310 }, { port: 4320 }],
    });
  });
});
