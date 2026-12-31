import { randomBytes } from "node:crypto";
import { deriveComputerKey, deriveDriveKey, deriveOrgKey, type Person } from "@polen/identity";
import {
  AgentComputerSpec,
  isAgentSubject,
  isDefaultComputerSpec,
  networkProfileLabel,
  type ComputerSchedule,
  type ComputerVersion,
} from "@polen/shared";
import {
  computerNameFor,
  type ComputerListing,
  type ComputerOwner,
  type ComputerTarget,
  type Computers,
  type OpenOptions,
  type OpenResult,
} from "../computers.ts";
import type { KubernetesApi, StatefulSet } from "./client.ts";
import {
  annotationChange,
  annotationRemoval,
  annotationValues,
  computerLabel,
  computerResourceNames,
  computerSpecAnnotation,
  engineImageOf,
  giOfQuantity,
  hasSlots,
  isManagedBy,
  lastActiveAnnotation,
  legacyComputerLabel,
  managedByLabel,
  managedBySelector,
  managedByValue,
  missingCurrentAnnotations,
  nextTaskAnnotation,
  ownerAnnotation,
  ownerNameAnnotation,
  ownerSubAnnotation,
  podTemplateOf,
  readAnnotation,
  readLegacyFirst,
  readTimestamp,
  renderComputer,
  secretNameFor,
  shapeAnnotation,
  shapeHash,
  slotPortsOf,
  templateAnnotation,
  templateHash,
  templateMatches,
  workClaimNameFor,
  type ComputerResourceNames,
  type ComputerShape,
  type ComputerTemplate,
} from "./template.ts";
import { ComputerSlots } from "./slots.ts";

export type ComputerChoices = {
  agentImages: ReadonlyMap<string, string>;
  networkProfiles: ReadonlySet<string>;
  maxDiskGi: number;
};

const noChoices: ComputerChoices = { agentImages: new Map(), networkProfiles: new Set(), maxDiskGi: 0 };

type Annotations = Record<string, string>;

function withChanges(annotations: Annotations, changes: Record<string, string | null>): Annotations {
  const merged: Annotations = { ...annotations };
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

export const readyCacheMs = 10_000;
export const readyRenewBehindMs = 30_000;
export const restartsPerSweep = 2;

function ownerAnnotations(person: Person): Record<string, string | null> {
  return {
    ...annotationValues(ownerSubAnnotation, person.sub),
    ...annotationChange(ownerNameAnnotation, person.name),
  };
}
const sweepIntervalMs = 60_000;
export const wakeBeforeTaskMs = 2 * 60_000;
export const saveActivityEveryMs = 2 * 60_000;
const sweepBlockedAgeMs = 5 * 60_000;
export const updateWhenIdleMs = 5 * 60_000;
const updateSettleMs = 10_000;
const updatePollMs = 500;
const overdueTaskMs = 10 * 60_000;

export class KubernetesComputers implements Computers {
  private readonly api: KubernetesApi;
  private readonly issuer: string;
  private readonly template: ComputerTemplate;
  private readonly identityMasterKey: Buffer;
  private readonly driveMasterKey: Buffer | null;
  private readonly orgMasterKey: Buffer | null;
  private readonly port: number;
  private readonly idleMs: number;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly blocked: (name: string, maxAgeMs?: number) => Promise<boolean>;
  private readonly choices: ComputerChoices;
  private readonly names: ComputerResourceNames;
  private readonly slots: ComputerSlots | null;
  private readonly handsOver: (email: string) => boolean;
  private readonly ready = new Map<string, { target: ComputerTarget; until: number }>();
  private readonly opening = new Map<string, Promise<OpenResult>>();
  private readonly knownSpec = new Map<string, string | null>();
  private readonly lastSeen = new Map<string, number>();
  private readonly unsaved = new Set<string>();
  private readonly nextTasks = new Map<string, string | null>();
  private timer: NodeJS.Timeout | null = null;

  constructor(options: {
    api: KubernetesApi;
    issuer: string;
    template: ComputerTemplate;
    identityMasterKey: Buffer;
    driveMasterKey?: Buffer | null;
    orgMasterKey?: Buffer | null;
    port: number;
    idleSeconds: number;
    now?: () => number;
    log?: (line: string) => void;
    blocked?: (name: string, maxAgeMs?: number) => Promise<boolean>;
    choices?: ComputerChoices;
    resourcePrefix?: string | null;
    handsOver?: (email: string) => boolean;
    fetch?: typeof fetch;
    betweenHandoversMs?: number;
    sweep?: boolean;
  }) {
    this.api = options.api;
    this.issuer = options.issuer;
    this.template = options.template;
    this.identityMasterKey = options.identityMasterKey;
    this.driveMasterKey = options.driveMasterKey ?? null;
    this.orgMasterKey = options.orgMasterKey ?? null;
    this.port = options.port;
    this.idleMs = options.idleSeconds * 1000;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
    this.blocked = options.blocked ?? (async () => false);
    this.choices = options.choices ?? noChoices;
    this.names = computerResourceNames(options.resourcePrefix ?? null);
    this.handsOver = options.handsOver ?? (() => true);
    const slotPorts = slotPortsOf(options.template);
    this.slots = slotPorts
      ? new ComputerSlots({
          api: options.api,
          ports: slotPorts,
          identityMasterKey: options.identityMasterKey,
          now: this.now,
          log: this.log,
          ...(options.fetch ? { fetch: options.fetch } : {}),
          ...(options.betweenHandoversMs === undefined ? {} : { betweenMs: options.betweenHandoversMs }),
        })
      : null;
    if (options.sweep !== false) {
      this.timer = setInterval(() => void this.sweep().catch(() => undefined), sweepIntervalMs);
      this.timer.unref();
    }
  }

  private host(name: string): string {
    return `${this.names.resource(name)}.${this.api.namespace}.svc`;
  }

  private target(name: string, port: number): ComputerTarget {
    return { name, url: new URL(`http://${this.host(name)}:${port}`) };
  }

  nameFor(person: Person): string {
    return computerNameFor(this.issuer, person);
  }

  async open(person: Person, spec?: AgentComputerSpec, options: OpenOptions = {}): Promise<OpenResult> {
    const name = this.nameFor(person);
    const specAnnotation = this.specAnnotationFor(person, spec);
    const cached = this.ready.get(name);
    const sameSpec = !isAgentSubject(person.sub) || this.knownSpec.get(name) === specAnnotation;
    if (cached && cached.until > this.now() && sameSpec) {
      return { state: "ready", target: cached.target };
    }
    const opening = this.opening.get(name) ?? this.beginOpening(name, person, specAnnotation);
    const known = options.renewBehind && cached && sameSpec && this.now() < cached.until + readyRenewBehindMs;
    return known ? { state: "ready", target: cached.target } : opening;
  }

  private beginOpening(name: string, person: Person, specAnnotation: string | null): Promise<OpenResult> {
    const opening = this.openFresh(name, person, specAnnotation)
      .then((result) => {
        if (result.state !== "ready") this.lost(name);
        return result;
      })
      .finally(() => this.opening.delete(name));
    this.opening.set(name, opening);
    return opening;
  }

  lost(name: string): void {
    this.ready.delete(name);
  }

  private specAnnotationFor(person: Person, spec: AgentComputerSpec | undefined): string | null {
    if (!isAgentSubject(person.sub) || !spec || isDefaultComputerSpec(spec)) return null;
    return JSON.stringify(AgentComputerSpec.parse(spec));
  }

  private shapeOf(annotations: Annotations): ComputerShape {
    if (!isAgentSubject(readAnnotation(annotations, ownerSubAnnotation) ?? null)) return {};
    const raw = annotations[computerSpecAnnotation];
    if (!raw) return {};
    let parsed: ReturnType<typeof AgentComputerSpec.safeParse>;
    try {
      parsed = AgentComputerSpec.safeParse(JSON.parse(raw));
    } catch {
      return {};
    }
    if (!parsed.success) return {};
    const spec = parsed.data;
    const image = spec.imageKey ? this.choices.agentImages.get(spec.imageKey) : undefined;
    const profile =
      spec.networkProfile && this.choices.networkProfiles.has(spec.networkProfile) ? spec.networkProfile : undefined;
    const disk = spec.diskGi !== null ? Math.min(spec.diskGi, this.choices.maxDiskGi) : 0;
    return {
      ...(image ? { workbenchImage: image } : {}),
      ...(profile ? { networkProfile: profile } : {}),
      ...(disk > 0 ? { workDiskGi: disk } : {}),
    };
  }

  private shapeFor(annotations: Annotations, owner: string): ComputerShape {
    return { ...this.shapeOf(annotations), ...(this.slots && this.handsOver(owner) ? { slots: true } : {}) };
  }

  private async readyTarget(name: string, set: StatefulSet): Promise<ComputerTarget | null> {
    if (!this.slots || !hasSlots(set.spec?.template)) {
      return (set.status?.readyReplicas ?? 0) >= 1 ? this.remember(name, this.port) : null;
    }
    const port = await this.slots.portInUse(name, this.host(name));
    return port === null ? null : this.remember(name, port);
  }

  private async ensureService(resource: string, service: Record<string, unknown>): Promise<void> {
    const wanted = service.spec as { publishNotReadyAddresses?: boolean; ports?: { port: number }[] };
    if (!wanted.publishNotReadyAddresses) return;
    const current = await this.api.getService(resource);
    if (!current) return;
    const ports = (list: { port: number }[] | undefined) => (list ?? []).map((entry) => entry.port).join(",");
    if (current.spec?.publishNotReadyAddresses && ports(current.spec.ports) === ports(wanted.ports)) return;
    await this.api.patchService(resource, { publishNotReadyAddresses: true, ports: wanted.ports });
  }

  private async ensureDisk(name: string, shape: ComputerShape): Promise<void> {
    if (!shape.workDiskGi) return;
    const claim = await this.api.getVolumeClaim(workClaimNameFor(this.names.resource(name)));
    if (!claim) return;
    const current = giOfQuantity(claim.spec?.resources?.requests?.storage);
    if (current === null || current >= shape.workDiskGi) return;
    await this.api.resizeVolumeClaim(claim.metadata.name, `${shape.workDiskGi}Gi`);
    this.log(`polen-gateway: the work disk of ${name} grows to ${shape.workDiskGi}Gi`);
  }

  private async openFresh(name: string, person: Person, specAnnotation: string | null): Promise<OpenResult> {
    try {
      if (await this.blocked(name)) return { state: "failed", name };
      const resource = this.names.resource(name);
      const existing = await this.api.getStatefulSet(resource);
      if (!existing) {
        await this.create(name, person, specAnnotation);
        this.knownSpec.set(name, specAnnotation);
        this.touch(name);
        return { state: "starting", name };
      }
      const annotations: Annotations = existing.metadata.annotations ?? {};
      const wanted: Record<string, string | null> = {
        ...ownerAnnotations(person),
        ...(isAgentSubject(person.sub) ? { [computerSpecAnnotation]: specAnnotation } : {}),
      };
      const specChanged = (annotations[computerSpecAnnotation] ?? null) !== (wanted[computerSpecAnnotation] ?? null);
      if (Object.entries(wanted).some(([key, value]) => (annotations[key] ?? null) !== value)) {
        await this.api.annotateStatefulSet(resource, wanted).catch(() => undefined);
      }
      const current = withChanges(annotations, wanted);
      this.knownSpec.set(name, current[computerSpecAnnotation] ?? null);
      if ((existing.spec?.replicas ?? 0) < 1) {
        await this.start(name, person.email, current);
        return { state: "starting", name };
      }
      if (specChanged && isAgentSubject(person.sub)) {
        const shape = this.shapeOf(current);
        await this.api
          .labelPod(`${resource}-0`, { [networkProfileLabel]: shape.networkProfile ?? null })
          .catch(() => this.log(`polen-gateway: the network profile of ${name} did not change`));
        await this.ensureDisk(name, shape).catch(() =>
          this.log(`polen-gateway: the work disk of ${name} did not grow`),
        );
      }
      const target = await this.readyTarget(name, existing);
      return target ? { state: "ready", target } : { state: "starting", name };
    } catch {
      return { state: "failed", name };
    }
  }

  private async blockedOr(name: string, onError: boolean): Promise<boolean> {
    try {
      return await this.blocked(name, sweepBlockedAgeMs);
    } catch {
      return onError;
    }
  }

  private serviceKeys(name: string): Record<string, string> {
    return {
      ...(this.driveMasterKey ? { POLEN_DRIVE_KEY: deriveDriveKey(this.driveMasterKey, name).toString("base64") } : {}),
      ...(this.orgMasterKey ? { POLEN_ORG_KEY: deriveOrgKey(this.orgMasterKey, name).toString("base64") } : {}),
    };
  }

  private async ensureServiceKeys(name: string): Promise<void> {
    const wanted = this.serviceKeys(name);
    if (Object.keys(wanted).length === 0) return;
    const secret = await this.api.getSecret(secretNameFor(this.names.resource(name)));
    if (!secret) return;
    const missing = Object.entries(wanted).filter(([key]) => !secret.data?.[key]);
    if (missing.length === 0) return;
    const added = Object.fromEntries(missing.map(([key, value]) => [key, Buffer.from(value).toString("base64")]));
    await this.api.replaceSecret(secret.metadata.name, { ...secret, data: { ...secret.data, ...added } });
  }

  private async start(name: string, owner: string, annotations: Annotations): Promise<void> {
    await this.ensureServiceKeys(name).catch(() => this.log(`polen-gateway: service keys not written for ${name}`));
    const shape = this.shapeFor(annotations, owner);
    await this.ensureDisk(name, shape).catch(() => this.log(`polen-gateway: the work disk of ${name} did not grow`));
    const resource = this.names.resource(name);
    const rendered = renderComputer(this.template, { computer: name, resource, owner, shape });
    const hash = templateHash(rendered.statefulSet);
    if (shape.slots) await this.ensureService(resource, rendered.service);
    if (!templateMatches(annotations, hash)) {
      await this.api.replaceStatefulSetTemplate(resource, podTemplateOf(rendered.statefulSet), {
        ...annotationValues(templateAnnotation, hash),
        [shapeAnnotation]: shapeHash(rendered.statefulSet, shape),
      });
    }
    await this.api.annotateStatefulSet(resource, {
      ...annotationValues(lastActiveAnnotation, new Date(this.now()).toISOString()),
      ...annotationRemoval(nextTaskAnnotation),
    });
    await this.api.scaleStatefulSet(resource, 1);
    this.touch(name);
  }

  private renderedFor(resource: string, owner: string, annotations: Annotations) {
    const shape = this.shapeFor(annotations, owner);
    const rendered = renderComputer(this.template, {
      computer: this.names.computer(resource),
      resource,
      owner,
      shape,
    });
    return {
      template: podTemplateOf(rendered.statefulSet),
      service: rendered.service,
      hash: templateHash(rendered.statefulSet),
      shape: shapeHash(rendered.statefulSet, shape),
      slots: shape.slots === true,
    };
  }

  private inPlaceImage(set: StatefulSet): string | null {
    const annotations: Annotations = set.metadata.annotations ?? {};
    const owner = readAnnotation(annotations, ownerAnnotation);
    if (!this.slots || !owner || !hasSlots(set.spec?.template)) return null;
    const wanted = this.renderedFor(set.metadata.name, owner, annotations);
    if (!wanted.slots || annotations[shapeAnnotation] !== wanted.shape) return null;
    const image = engineImageOf(wanted.template);
    return image && !this.slots.needsRestart(this.names.computer(set.metadata.name), image) ? image : null;
  }

  private async moveInPlace(set: StatefulSet, image: string): Promise<void> {
    const resource = set.metadata.name;
    const name = this.names.computer(resource);
    await this.slots?.moveTo({ name, resource, host: this.host(name), image });
  }

  private outdatedSet(set: StatefulSet): boolean {
    const annotations: Annotations = set.metadata.annotations ?? {};
    const owner = readAnnotation(annotations, ownerAnnotation);
    if (!owner) return false;
    return !templateMatches(annotations, this.renderedFor(set.metadata.name, owner, annotations).hash);
  }

  private async refresh(set: StatefulSet): Promise<boolean> {
    const annotations: Annotations = set.metadata.annotations ?? {};
    const owner = readAnnotation(annotations, ownerAnnotation);
    if (!owner || !this.outdatedSet(set)) return false;
    const { template, service, hash, shape, slots } = this.renderedFor(set.metadata.name, owner, annotations);
    if (slots) await this.ensureService(set.metadata.name, service);
    await this.api.replaceStatefulSetTemplate(set.metadata.name, template, {
      ...annotationValues(templateAnnotation, hash),
      [shapeAnnotation]: shape,
    });
    this.ready.delete(this.names.computer(set.metadata.name));
    this.log(`polen-gateway: ${set.metadata.name} moved to the current version`);
    return true;
  }

  async version(name: string): Promise<ComputerVersion> {
    const set = await this.api.getStatefulSet(this.names.resource(name));
    if (!set || (set.spec?.replicas ?? 0) < 1) return { outdated: false, inPlace: false };
    return {
      outdated: this.outdatedSet(set) && this.inPlaceImage(set) === null,
      inPlace: this.slots !== null && hasSlots(set.spec?.template),
    };
  }

  async changing(name: string): Promise<boolean> {
    return this.slots ? this.slots.changing(name, this.host(name)) : false;
  }

  async update(name: string): Promise<boolean> {
    const resource = this.names.resource(name);
    const set = await this.api.getStatefulSet(resource);
    if (!set || (set.spec?.replicas ?? 0) < 1) return false;
    if (!(await this.refresh(set))) return false;
    for (let waited = 0; waited < updateSettleMs; waited += updatePollMs) {
      const current = await this.api.getStatefulSet(resource).catch(() => null);
      if ((current?.status?.readyReplicas ?? 0) < 1) break;
      await new Promise((resolve) => setTimeout(resolve, updatePollMs));
    }
    return true;
  }

  private remember(name: string, port: number): ComputerTarget {
    const target = this.target(name, port);
    this.ready.set(name, { target, until: this.now() + readyCacheMs });
    return target;
  }

  private async create(name: string, person: Person, specAnnotation: string | null): Promise<void> {
    const shape = this.shapeFor(
      {
        [ownerSubAnnotation.current]: person.sub,
        ...(specAnnotation ? { [computerSpecAnnotation]: specAnnotation } : {}),
      },
      person.email,
    );
    const resource = this.names.resource(name);
    const rendered = renderComputer(this.template, { computer: name, resource, owner: person.email, shape });
    const secret = secretNameFor(resource);
    if (!(await this.api.exists("secrets", secret))) {
      await this.api.create("secrets", {
        apiVersion: "v1",
        kind: "Secret",
        type: "Opaque",
        metadata: {
          name: secret,
          labels: { [managedByLabel]: managedByValue, [computerLabel]: resource, [legacyComputerLabel]: resource },
        },
        stringData: {
          POLEN_IDENTITY_KEY: deriveComputerKey(this.identityMasterKey, name).toString("base64"),
          POLEN_MASTER_KEY: randomBytes(32).toString("base64"),
          ...this.serviceKeys(name),
        },
      });
    }
    if (!(await this.api.exists("services", resource))) await this.api.create("services", rendered.service);
    const metadata = rendered.statefulSet.metadata as { annotations: Record<string, string> };
    Object.assign(
      metadata.annotations,
      annotationValues(lastActiveAnnotation, new Date(this.now()).toISOString()),
      annotationValues(templateAnnotation, templateHash(rendered.statefulSet)),
      { [shapeAnnotation]: shapeHash(rendered.statefulSet, shape) },
      annotationValues(ownerSubAnnotation, person.sub),
      ...(person.name === null ? [] : [annotationValues(ownerNameAnnotation, person.name)]),
    );
    if (specAnnotation) metadata.annotations[computerSpecAnnotation] = specAnnotation;
    await this.api.createStatefulSet(rendered.statefulSet);
  }

  async running(name: string): Promise<ComputerTarget | null> {
    const cached = this.ready.get(name);
    if (cached && cached.until > this.now()) return cached.target;
    try {
      const existing = await this.api.getStatefulSet(this.names.resource(name));
      if (!existing || (existing.spec?.replicas ?? 0) < 1) return null;
      return await this.readyTarget(name, existing);
    } catch {
      return null;
    }
  }

  async ownerOf(name: string): Promise<ComputerOwner | null> {
    const set = await this.api.getStatefulSet(this.names.resource(name));
    if (!set || !isManagedBy(set.metadata.labels)) return null;
    const annotations: Record<string, string> = set.metadata.annotations ?? {};
    const email = readAnnotation(annotations, ownerAnnotation);
    if (!email) return null;
    return {
      sub: readAnnotation(annotations, ownerSubAnnotation) ?? null,
      email,
      name: readAnnotation(annotations, ownerNameAnnotation) ?? null,
    };
  }

  async list(): Promise<ComputerListing[]> {
    const sets = await this.api.listStatefulSets(managedBySelector);
    const listings: ComputerListing[] = [];
    for (const set of sets) {
      const annotations: Record<string, string> = set.metadata.annotations ?? {};
      const email = readAnnotation(annotations, ownerAnnotation);
      if (!email) continue;
      const name = this.names.computer(set.metadata.name);
      const seen = Math.max(readTimestamp(annotations, lastActiveAnnotation), this.lastSeen.get(name) ?? 0);
      listings.push({
        name,
        owner: {
          sub: readAnnotation(annotations, ownerSubAnnotation) ?? null,
          email,
          name: readAnnotation(annotations, ownerNameAnnotation) ?? null,
        },
        lastActiveAt: seen > 0 ? new Date(seen).toISOString() : null,
      });
    }
    return listings;
  }

  touch(name: string): void {
    this.lastSeen.set(name, this.now());
    this.unsaved.add(name);
  }

  report(name: string, schedule: ComputerSchedule): void {
    if (schedule.busy) this.touch(name);
    this.nextTasks.set(name, schedule.nextRunAt === null ? null : new Date(schedule.nextRunAt).toISOString());
  }

  async sweep(): Promise<void> {
    const sets = await this.api.listStatefulSets(managedBySelector);
    const pending = new Set(this.unsaved);
    this.unsaved.clear();
    const reported = new Map(this.nextTasks);
    this.nextTasks.clear();
    let restarts = 0;
    for (const set of sets) {
      const resource = set.metadata.name;
      const name = this.names.computer(resource);
      const annotations: Record<string, string> = set.metadata.annotations ?? {};
      const missing = missingCurrentAnnotations(annotations);
      if (Object.keys(missing).length > 0) await this.api.annotateStatefulSet(resource, missing).catch(() => undefined);
      const savedAt = readTimestamp(annotations, lastActiveAnnotation);
      const seen = this.lastSeen.get(name) ?? 0;
      if (pending.has(name) && seen > savedAt && this.now() - savedAt < saveActivityEveryMs) {
        this.unsaved.add(name);
      } else if (pending.has(name) && seen > savedAt) {
        await this.api
          .annotateStatefulSet(resource, annotationValues(lastActiveAnnotation, new Date(seen).toISOString()))
          .catch(() => this.unsaved.add(name));
      }
      const report = reported.get(name);
      const storedNextTask = readLegacyFirst(annotations, nextTaskAnnotation) ?? null;
      if (report !== undefined && report !== storedNextTask) {
        await this.api.annotateStatefulSet(resource, annotationChange(nextTaskAnnotation, report)).catch(() => {
          if (!this.nextTasks.has(name)) this.nextTasks.set(name, report);
        });
      }
      const nextTask = Date.parse(report === undefined ? (storedNextTask ?? "") : (report ?? ""));
      const untilTask = Number.isNaN(nextTask) ? Number.POSITIVE_INFINITY : nextTask - this.now();
      if ((set.spec?.replicas ?? 0) < 1) {
        const owner = readAnnotation(annotations, ownerAnnotation);
        if (untilTask <= wakeBeforeTaskMs && owner && !(await this.blockedOr(name, true))) {
          await this.start(name, owner, annotations).catch(() => undefined);
        }
        continue;
      }
      if (await this.blockedOr(name, false)) {
        await this.api.scaleStatefulSet(resource, 0).catch(() => undefined);
        this.ready.delete(name);
        continue;
      }
      if (untilTask <= wakeBeforeTaskMs && untilTask > -overdueTaskMs) continue;
      const idleFor = this.now() - Math.max(savedAt, seen);
      if (idleFor <= this.idleMs) {
        const image = this.inPlaceImage(set);
        if (image) await this.moveInPlace(set, image).catch(() => undefined);
        else if (idleFor >= updateWhenIdleMs && restarts < restartsPerSweep) {
          if (await this.refresh(set).catch(() => false)) restarts += 1;
        }
        continue;
      }
      await this.api.scaleStatefulSet(resource, 0).catch(() => undefined);
      this.ready.delete(name);
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
