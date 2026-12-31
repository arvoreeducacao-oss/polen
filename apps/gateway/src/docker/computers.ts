import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { deriveComputerKey, deriveDriveKey, deriveOrgKey, type Person } from "@polen/identity";
import {
  AgentComputerSpec,
  isAgentSubject,
  isDefaultComputerSpec,
  type ComputerSchedule,
  type ComputerVersion,
} from "@polen/shared";
import {
  computerNameFor,
  type ComputerListing,
  type ComputerOwner,
  type ComputerTarget,
  type Computers,
  type OpenResult,
} from "../computers.ts";
import type { ComputerChoices } from "../kubernetes/computers.ts";
import { attachedNetworks, type DockerApi } from "./client.ts";
import type { ComputerRecord, ComputerRecords } from "./records.ts";
import {
  computerLabel,
  engineContainerName,
  managedByLabel,
  legacyManagedByValue,
  managedByValue,
  readLabel,
  networksFor,
  renderComputer,
  roleLabel,
  scratchVolumeNames,
  specLabel,
  workbenchContainerName,
  type DockerComputerSettings,
} from "./spec.ts";

const readyCacheMs = 10_000;
const sweepIntervalMs = 60_000;
const stopGraceSeconds = 30;
const probeTimeoutMs = 1_500;
export const wakeBeforeTaskMs = 2 * 60_000;
export const updateWhenIdleMs = 5 * 60_000;
const overdueTaskMs = 10 * 60_000;

type ComputerState = {
  present: boolean;
  engine: boolean;
  workbench: boolean;
  spec: string | null;
  networks: string[];
};

const absent: ComputerState = { present: false, engine: false, workbench: false, spec: null, networks: [] };

const noChoices: ComputerChoices = { agentImages: new Map(), networkProfiles: new Set(), maxDiskGi: 0 };

type ComputerShape = { workbenchImage?: string; profile?: string };

function specKey(spec: AgentComputerSpec | null): string | null {
  return spec ? JSON.stringify(spec) : null;
}

export function tcpProbe(target: URL): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: target.hostname, port: Number(target.port) });
    const finish = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(probeTimeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 120) : "unknown";
}

export class DockerComputers implements Computers {
  private readonly api: DockerApi;
  private readonly records: ComputerRecords;
  private readonly issuer: string;
  private readonly settings: DockerComputerSettings;
  private readonly identityMasterKey: Buffer;
  private readonly driveMasterKey: Buffer | null;
  private readonly orgMasterKey: Buffer | null;
  private readonly idleMs: number;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly blocked: (name: string) => Promise<boolean>;
  private readonly probe: (target: URL) => Promise<boolean>;
  private readonly choices: ComputerChoices;
  private readonly knownSpec = new Map<string, string | null>();
  private readonly ready = new Map<string, { target: ComputerTarget; until: number }>();
  private readonly opening = new Map<string, { spec: string | null; result: Promise<OpenResult> }>();
  private readonly starting = new Map<string, Promise<void>>();
  private readonly failed = new Set<string>();
  private readonly lastSeen = new Map<string, number>();
  private readonly unsaved = new Set<string>();
  private readonly nextTasks = new Map<string, string | null>();
  private timer: NodeJS.Timeout | null = null;
  private sweeping: Promise<void> | null = null;

  constructor(options: {
    api: DockerApi;
    records: ComputerRecords;
    issuer: string;
    settings: DockerComputerSettings;
    identityMasterKey: Buffer;
    driveMasterKey?: Buffer | null;
    orgMasterKey?: Buffer | null;
    idleSeconds: number;
    now?: () => number;
    log?: (line: string) => void;
    blocked?: (name: string) => Promise<boolean>;
    probe?: (target: URL) => Promise<boolean>;
    choices?: ComputerChoices;
    sweep?: boolean;
  }) {
    this.api = options.api;
    this.records = options.records;
    this.issuer = options.issuer;
    this.settings = options.settings;
    this.identityMasterKey = options.identityMasterKey;
    this.driveMasterKey = options.driveMasterKey ?? null;
    this.orgMasterKey = options.orgMasterKey ?? null;
    this.idleMs = options.idleSeconds * 1000;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
    this.blocked = options.blocked ?? (async () => false);
    this.probe = options.probe ?? tcpProbe;
    this.choices = options.choices ?? noChoices;
    if (options.sweep !== false) {
      this.timer = setInterval(() => void this.sweep().catch(() => undefined), sweepIntervalMs);
      this.timer.unref();
    }
  }

  private target(name: string): ComputerTarget {
    return { name, url: new URL(`http://${engineContainerName(name)}:${this.settings.port}`) };
  }

  nameFor(person: Person): string {
    return computerNameFor(this.issuer, person);
  }

  async open(person: Person, spec?: AgentComputerSpec): Promise<OpenResult> {
    const name = this.nameFor(person);
    const wanted = this.specFor(person, spec);
    const cached = this.ready.get(name);
    const key = specKey(wanted);
    const sameSpec = !isAgentSubject(person.sub) || this.knownSpec.get(name) === key;
    if (cached && cached.until > this.now() && sameSpec) return { state: "ready", target: cached.target };
    const pending = this.opening.get(name);
    if (pending) {
      if (pending.spec === key) return pending.result;
      return pending.result.then(() => this.open(person, spec));
    }
    const result = this.openFresh(name, person, wanted).finally(() => this.opening.delete(name));
    this.opening.set(name, { spec: key, result });
    return result;
  }

  private specFor(person: Person, spec: AgentComputerSpec | undefined): AgentComputerSpec | null {
    if (!isAgentSubject(person.sub) || !spec || isDefaultComputerSpec(spec)) return null;
    return AgentComputerSpec.parse(spec);
  }

  private shapeOf(record: ComputerRecord): ComputerShape {
    const spec = isAgentSubject(record.owner.sub) ? record.spec : null;
    if (!spec) return {};
    const image = spec.imageKey ? this.choices.agentImages.get(spec.imageKey) : undefined;
    const profile =
      spec.networkProfile &&
      this.choices.networkProfiles.has(spec.networkProfile) &&
      this.settings.profiles[spec.networkProfile]
        ? spec.networkProfile
        : undefined;
    return { ...(image ? { workbenchImage: image } : {}), ...(profile ? { profile } : {}) };
  }

  private async alignNetworks(record: ComputerRecord, attached: readonly string[]): Promise<void> {
    const wanted = networksFor(this.settings, this.shapeOf(record).profile);
    const extra = attached.filter((network) => network !== this.settings.network && !wanted.includes(network));
    const missing = wanted.filter((network) => !attached.includes(network));
    if (extra.length === 0 && missing.length === 0) return;
    const engine = engineContainerName(record.name);
    for (const network of extra) await this.api.disconnectNetwork(network, engine);
    for (const network of missing) await this.api.connectNetwork(network, engine);
    this.log(`polen-gateway: the networks of ${record.name} follow its profile again`);
  }

  private async openFresh(name: string, person: Person, spec: AgentComputerSpec | null): Promise<OpenResult> {
    try {
      if (await this.blocked(name)) return { state: "failed", name };
      if (this.failed.delete(name)) return { state: "failed", name };
      const record = await this.recordFor(name, person, spec);
      if (this.starting.has(name)) return { state: "starting", name };
      const state = await this.state(name);
      if (state.engine && state.workbench) {
        try {
          await this.alignNetworks(record, state.networks);
        } catch {
          this.ready.delete(name);
          this.knownSpec.delete(name);
          this.log(`polen-gateway: the networks of ${name} did not change`);
          return { state: "starting", name };
        }
        this.knownSpec.set(name, specKey(record.spec));
        if (await this.probe(this.target(name).url)) return { state: "ready", target: this.remember(name) };
        return { state: "starting", name };
      }
      this.knownSpec.set(name, specKey(record.spec));
      this.bringUp(record);
      return { state: "starting", name };
    } catch {
      return { state: "failed", name };
    }
  }

  private async recordFor(name: string, person: Person, spec: AgentComputerSpec | null): Promise<ComputerRecord> {
    const existing = await this.records.read(name);
    const owner = { email: person.email.toLowerCase(), sub: person.sub, name: person.name };
    if (!existing) {
      const created: ComputerRecord = {
        name,
        owner,
        masterKey: randomBytes(32).toString("base64"),
        lastActiveAt: new Date(this.now()).toISOString(),
        nextTaskAt: null,
        spec,
      };
      await this.records.write(created);
      return created;
    }
    if (
      specKey(existing.spec) === specKey(spec) &&
      existing.owner.email === owner.email &&
      existing.owner.sub === owner.sub &&
      existing.owner.name === owner.name
    ) {
      return existing;
    }
    const updated = { ...existing, owner, spec };
    await this.records.write(updated);
    return updated;
  }

  private async blockedOr(name: string, onError: boolean): Promise<boolean> {
    try {
      return await this.blocked(name);
    } catch {
      return onError;
    }
  }

  private secretsFor(record: ComputerRecord): Record<string, string> {
    return {
      POLEN_IDENTITY_KEY: deriveComputerKey(this.identityMasterKey, record.name).toString("base64"),
      POLEN_MASTER_KEY: record.masterKey,
      ...(this.driveMasterKey
        ? { POLEN_DRIVE_KEY: deriveDriveKey(this.driveMasterKey, record.name).toString("base64") }
        : {}),
      ...(this.orgMasterKey ? { POLEN_ORG_KEY: deriveOrgKey(this.orgMasterKey, record.name).toString("base64") } : {}),
    };
  }

  private render(record: ComputerRecord) {
    return renderComputer(this.settings, {
      computer: record.name,
      owner: record.owner.email,
      secrets: this.secretsFor(record),
      ...this.shapeOf(record),
    });
  }

  private async state(name: string): Promise<ComputerState> {
    const [engine, workbench] = await Promise.all([
      this.api.inspectContainer(engineContainerName(name)),
      this.api.inspectContainer(workbenchContainerName(name)),
    ]);
    return {
      present: engine !== null || workbench !== null,
      engine: engine?.State.Running ?? false,
      workbench: workbench?.State.Running ?? false,
      spec: readLabel(engine?.Config?.Labels, specLabel) ?? null,
      networks: attachedNetworks(engine?.NetworkSettings),
    };
  }

  private async states(): Promise<Map<string, ComputerState>> {
    const listed = await Promise.all([
      this.api.listContainers(`${managedByLabel.current}=${managedByValue}`),
      this.api.listContainers(`${managedByLabel.legacy}=${legacyManagedByValue}`),
    ]);
    const containers = new Map(listed.flat().map((container) => [container.Id, container]));
    const states = new Map<string, ComputerState>();
    for (const container of containers.values()) {
      const name = readLabel(container.Labels, computerLabel);
      const role = readLabel(container.Labels, roleLabel);
      if (!name || (role !== "engine" && role !== "workbench")) continue;
      const state = states.get(name) ?? absent;
      const running = container.State === "running";
      if (role === "engine") {
        states.set(name, {
          ...state,
          present: true,
          engine: running,
          spec: readLabel(container.Labels, specLabel) ?? null,
          networks: attachedNetworks(container.NetworkSettings),
        });
      } else states.set(name, { ...state, present: true, workbench: running });
    }
    return states;
  }

  private async ensureImage(image: string): Promise<void> {
    if (await this.api.hasImage(image)) return;
    await this.api.pullImage(image);
    if (!(await this.api.hasImage(image))) throw new Error("image_missing");
  }

  private async removeContainers(name: string): Promise<void> {
    await this.api.removeContainer(workbenchContainerName(name));
    await this.api.removeContainer(engineContainerName(name));
  }

  private async checkNetworks(extra: readonly string[]): Promise<void> {
    const closed = await this.api.inspectNetwork(this.settings.network);
    if (!closed) throw new Error("network_missing");
    if (closed.Internal !== true) throw new Error("network_not_internal");
    for (const name of extra) {
      if (!(await this.api.inspectNetwork(name))) throw new Error("network_missing");
    }
  }

  private async create(started: ComputerRecord): Promise<void> {
    const record = (await this.records.read(started.name)) ?? started;
    const rendered = this.render(record);
    await this.checkNetworks(rendered.networks);
    await this.removeContainers(record.name);
    await this.ensureImage(this.settings.computerImage);
    await this.ensureImage(rendered.workbench.body.Image);
    for (const volume of [...rendered.volumes.persistent, ...rendered.volumes.scratch]) {
      await this.api.createVolume(volume);
    }
    await this.api.createContainer(rendered.engine.name, rendered.engine.body);
    for (const network of rendered.networks) await this.api.connectNetwork(network, rendered.engine.name);
    await this.api.createContainer(rendered.workbench.name, rendered.workbench.body);
    await this.api.startContainer(rendered.engine.name);
    await this.api.startContainer(rendered.workbench.name);
    const current = (await this.records.read(record.name)) ?? record;
    await this.records.write({ ...current, lastActiveAt: new Date(this.now()).toISOString(), nextTaskAt: null });
  }

  private bringUp(record: ComputerRecord): Promise<void> {
    const pending = this.starting.get(record.name);
    if (pending) return pending;
    this.failed.delete(record.name);
    const work = this.create(record)
      .then(() => this.touch(record.name))
      .catch((error: unknown) => {
        this.failed.add(record.name);
        this.log(`polen-gateway: ${record.name} did not start: ${reason(error)}`);
        return this.removeContainers(record.name).catch(() => undefined);
      })
      .finally(() => this.starting.delete(record.name));
    this.starting.set(record.name, work);
    return work;
  }

  private async stop(name: string): Promise<void> {
    this.ready.delete(name);
    await Promise.all([
      this.api.stopContainer(workbenchContainerName(name), stopGraceSeconds),
      this.api.stopContainer(engineContainerName(name), stopGraceSeconds),
    ]);
    await this.removeContainers(name);
    for (const volume of scratchVolumeNames(name)) await this.api.removeVolume(volume);
  }

  private outdatedState(record: ComputerRecord, state: ComputerState): boolean {
    return state.engine && state.spec !== this.render(record).hash;
  }

  private async refresh(record: ComputerRecord, state: ComputerState): Promise<boolean> {
    if (!this.outdatedState(record, state) || this.starting.has(record.name)) return false;
    await this.stop(record.name);
    void this.bringUp(record);
    this.log(`polen-gateway: ${record.name} moved to the current version`);
    return true;
  }

  async version(name: string): Promise<ComputerVersion> {
    const record = await this.records.read(name);
    return { outdated: record !== null && this.outdatedState(record, await this.state(name)), inPlace: false };
  }

  async update(name: string): Promise<boolean> {
    const record = await this.records.read(name);
    if (!record) return false;
    return this.refresh(record, await this.state(name));
  }

  private remember(name: string): ComputerTarget {
    const target = this.target(name);
    this.ready.set(name, { target, until: this.now() + readyCacheMs });
    return target;
  }

  async running(name: string): Promise<ComputerTarget | null> {
    const cached = this.ready.get(name);
    if (cached && cached.until > this.now()) return cached.target;
    try {
      if (!(await this.records.read(name))) return null;
      const state = await this.state(name);
      if (!state.engine || !state.workbench) return null;
      if (!(await this.probe(this.target(name).url))) return null;
      return this.remember(name);
    } catch {
      return null;
    }
  }

  async ownerOf(name: string): Promise<ComputerOwner | null> {
    const record = await this.records.read(name);
    return record ? { ...record.owner } : null;
  }

  async list(): Promise<ComputerListing[]> {
    return (await this.records.list()).map((record) => {
      const saved = Date.parse(record.lastActiveAt ?? "");
      const seen = Math.max(Number.isNaN(saved) ? 0 : saved, this.lastSeen.get(record.name) ?? 0);
      return {
        name: record.name,
        owner: { ...record.owner },
        lastActiveAt: seen > 0 ? new Date(seen).toISOString() : null,
      };
    });
  }

  touch(name: string): void {
    this.lastSeen.set(name, this.now());
    this.unsaved.add(name);
  }

  report(name: string, schedule: ComputerSchedule): void {
    if (schedule.busy) this.touch(name);
    this.nextTasks.set(name, schedule.nextRunAt === null ? null : new Date(schedule.nextRunAt).toISOString());
  }

  async settle(): Promise<void> {
    await Promise.all([...this.starting.values()]);
  }

  sweep(): Promise<void> {
    this.sweeping ??= this.sweepOnce().finally(() => {
      this.sweeping = null;
    });
    return this.sweeping;
  }

  private async sweepOnce(): Promise<void> {
    const [records, states] = await Promise.all([this.records.list(), this.states()]);
    const pending = new Set(this.unsaved);
    this.unsaved.clear();
    const reported = new Map(this.nextTasks);
    this.nextTasks.clear();
    for (const stored of records) {
      const name = stored.name;
      let record = stored;
      const saved = Date.parse(record.lastActiveAt ?? "");
      const savedAt = Number.isNaN(saved) ? 0 : saved;
      const seen = this.lastSeen.get(name) ?? 0;
      const report = reported.get(name);
      const activeChanged = pending.has(name) && seen > savedAt;
      const taskChanged = report !== undefined && report !== record.nextTaskAt;
      if (activeChanged || taskChanged) {
        const next = {
          ...record,
          ...(activeChanged ? { lastActiveAt: new Date(seen).toISOString() } : {}),
          ...(taskChanged ? { nextTaskAt: report } : {}),
        };
        try {
          await this.records.write(next);
          record = next;
        } catch {
          if (activeChanged) this.unsaved.add(name);
          if (taskChanged && !this.nextTasks.has(name)) this.nextTasks.set(name, report);
        }
      }
      const nextTask = Date.parse((report === undefined ? record.nextTaskAt : report) ?? "");
      const untilTask = Number.isNaN(nextTask) ? Number.POSITIVE_INFINITY : nextTask - this.now();
      const state = states.get(name) ?? absent;
      if (this.starting.has(name)) continue;
      if (!state.engine || !state.workbench) {
        if (state.present) await this.stop(name).catch(() => undefined);
        if (untilTask <= wakeBeforeTaskMs && !(await this.blockedOr(name, true))) void this.bringUp(record);
        continue;
      }
      if (await this.blockedOr(name, false)) {
        await this.stop(name).catch(() => undefined);
        continue;
      }
      await this.alignNetworks(record, state.networks).catch(() =>
        this.log(`polen-gateway: the networks of ${name} did not change`),
      );
      if (untilTask <= wakeBeforeTaskMs && untilTask > -overdueTaskMs) continue;
      const idleFor = this.now() - Math.max(savedAt, seen);
      if (idleFor <= this.idleMs) {
        if (idleFor >= updateWhenIdleMs) await this.refresh(record, state).catch(() => false);
        continue;
      }
      await this.stop(name).catch(() => undefined);
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
