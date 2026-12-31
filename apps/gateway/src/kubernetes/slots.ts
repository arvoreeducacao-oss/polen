import { deriveComputerKey } from "@polen/identity";
import { callSlot, deriveSlotKey } from "@polen/identity/handover";
import {
  otherSlot,
  SlotState,
  slotStatePath,
  slotTakeOverPath,
  workbenchOutdated,
  type SlotName,
} from "@polen/shared/handover";
import type { KubernetesApi } from "./client.ts";
import { slotContainers, slotImageAnnotations } from "./template.ts";

export type SlotPorts = Record<SlotName, number>;
export type SlotStates = Record<SlotName, SlotState | null>;

const stateTimeoutMs = 2_000;
const takeOverTimeoutMs = 5_000;
export const betweenHandoversMs = 10 * 60_000;
export const retryFailedHandoverMs = 30 * 60_000;
export const changeShownMs = 3 * 60_000;
const changingHands = new Set<SlotState["phase"]>(["taking", "yielding", "yielded"]);
const answering = new Set<SlotState["phase"]>(["waiting", "taking", "active", "yielding", "yielded"]);

type Failure = { image: string; at: number };

function activeFirst(reads: readonly Promise<SlotState | null>[]): Promise<SlotState | null> {
  const active = reads.map(async (read) => {
    const state = await read;
    if (state?.phase !== "active") throw new Error("not_active");
    return state;
  });
  return Promise.any(active).catch(() => null);
}

export class ComputerSlots {
  private readonly api: KubernetesApi;
  private readonly ports: SlotPorts;
  private readonly identityMasterKey: Buffer;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly send: typeof fetch | undefined;
  private readonly betweenMs: number;
  private readonly failures = new Map<string, Failure>();
  private readonly needRestart = new Map<string, string>();

  constructor(options: {
    api: KubernetesApi;
    ports: SlotPorts;
    identityMasterKey: Buffer;
    now: () => number;
    log: (line: string) => void;
    fetch?: typeof fetch;
    betweenMs?: number;
  }) {
    this.api = options.api;
    this.ports = options.ports;
    this.identityMasterKey = options.identityMasterKey;
    this.now = options.now;
    this.log = options.log;
    this.send = options.fetch;
    this.betweenMs = options.betweenMs ?? betweenHandoversMs;
  }

  async portInUse(name: string, host: string): Promise<number | null> {
    const reads = this.reads(name, host);
    const first = await activeFirst(Object.values(reads));
    if (first) return this.ports[first.slot];
    const states = { a: await reads.a, b: await reads.b };
    const alive = (["a", "b"] as const).find((candidate) => {
      const state = states[candidate];
      return state !== null && answering.has(state.phase);
    });
    return alive ? this.ports[alive] : null;
  }

  async changing(name: string, host: string): Promise<boolean> {
    const states = Object.values(await this.states(name, host)).filter((state) => state !== null);
    if (states.some((state) => changingHands.has(state.phase))) return true;
    const active = states.find((state) => state.phase === "active");
    const next = states.find((state) => state !== active);
    if (!active || !next || next.failure) return false;
    if (next.phase === "waiting") return next.waitingFor.length === 0;
    const startedAt = Date.parse(next.startedAt);
    const newer = startedAt - Date.parse(active.since) >= this.betweenMs;
    return next.phase === "relaying" && newer && this.now() - startedAt < changeShownMs;
  }

  needsRestart(name: string, image: string): boolean {
    return this.needRestart.get(name) === image;
  }

  async moveTo(input: { name: string; resource: string; host: string; image: string }): Promise<void> {
    const { name, resource, host, image } = input;
    const states = await this.states(name, host);
    const active = (["a", "b"] as const).find((slot) => states[slot]?.phase === "active");
    if (!active) return;
    const pod = await this.api.getPod(`${resource}-0`);
    const imageOf = (slot: SlotName) =>
      pod?.spec?.containers.find((container) => container.name === slotContainers[slot])?.image ?? null;
    if (!pod || imageOf(active) === image) return;
    const free = otherSlot(active);
    if (imageOf(free) === null) return;
    const activeSince = Date.parse(states[active]?.since ?? "");
    if (this.now() - activeSince < this.betweenMs) return;
    if (imageOf(free) !== image) {
      await this.api.setPodImage(pod.metadata.name, slotContainers[free], image, {
        [slotImageAnnotations[free]]: new Date(this.now()).toISOString(),
      });
      this.log(`polen-gateway: ${resource} is getting the current version in slot ${free}`);
      return;
    }
    const waiting = states[free];
    if (waiting?.phase !== "relaying") return;
    const changedAt = Date.parse(pod.metadata.annotations?.[slotImageAnnotations[free]] ?? "");
    if (!Number.isNaN(changedAt) && Date.parse(waiting.startedAt) < changedAt) return;
    if (waiting.failure === workbenchOutdated) {
      this.needRestart.set(name, image);
      return;
    }
    const failed = this.failures.get(name);
    if (waiting.failure && failed?.image !== image) {
      this.failures.set(name, { image, at: this.now() });
      this.log(`polen-gateway: ${resource} stayed on its version: ${waiting.failure}`);
      return;
    }
    if (waiting.failure && failed && this.now() - failed.at < retryFailedHandoverMs) return;
    this.failures.delete(name);
    await callSlot({
      origin: this.origin(host, free),
      method: "POST",
      path: slotTakeOverPath,
      key: this.keyOf(name),
      computer: name,
      timeoutMs: takeOverTimeoutMs,
      ...(this.send ? { fetch: this.send } : {}),
    });
  }

  private async states(name: string, host: string): Promise<SlotStates> {
    const { a, b } = this.reads(name, host);
    return { a: await a, b: await b };
  }

  private reads(name: string, host: string): Record<SlotName, Promise<SlotState | null>> {
    const read = async (slot: SlotName) => {
      const answer = await callSlot({
        origin: this.origin(host, slot),
        method: "GET",
        path: slotStatePath,
        key: this.keyOf(name),
        computer: name,
        timeoutMs: stateTimeoutMs,
        ...(this.send ? { fetch: this.send } : {}),
      });
      const parsed = SlotState.safeParse(answer?.body);
      return parsed.success && parsed.data.slot === slot ? parsed.data : null;
    };
    return { a: read("a"), b: read("b") };
  }

  private origin(host: string, slot: SlotName): string {
    return `http://${host}:${this.ports[slot]}`;
  }

  private keyOf(name: string): Buffer {
    return deriveSlotKey(deriveComputerKey(this.identityMasterKey, name));
  }
}
