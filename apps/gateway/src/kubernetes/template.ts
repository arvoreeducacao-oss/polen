import { createHash } from "node:crypto";
import { parseAllDocuments } from "yaml";
import { z } from "zod";
import { networkProfileLabel } from "@polen/shared";
import type { SlotName } from "@polen/shared/handover";
import { computerNamePrefix } from "../computers.ts";

export const computerLabel = "polen.dev/computer";
export const legacyComputerLabel = "moss/computer";
export const managedByLabel = "app.kubernetes.io/managed-by";
export const managedByValue = "moss-gateway";
export const recognizedManagedByValues = ["polen-gateway", "moss-gateway"] as const;
export const managedBySelector = `${managedByLabel} in (${recognizedManagedByValues.join(",")})`;

export type AnnotationKey = { current: string; legacy: string };

function annotationKey(name: string): AnnotationKey {
  return { current: `polen.dev/${name}`, legacy: `moss/${name}` };
}

export const ownerAnnotation = annotationKey("owner");
export const ownerSubAnnotation = annotationKey("owner-sub");
export const ownerNameAnnotation = annotationKey("owner-name");
export const lastActiveAnnotation = annotationKey("last-active");
export const templateAnnotation = annotationKey("template");
export const nextTaskAnnotation = annotationKey("next-task");

export function isManagedBy(labels: Record<string, string> | null | undefined): boolean {
  return recognizedManagedByValues.some((value) => labels?.[managedByLabel] === value);
}

export function readAnnotation(
  annotations: Record<string, string> | null | undefined,
  key: AnnotationKey,
): string | undefined {
  return annotations?.[key.current] ?? annotations?.[key.legacy];
}

export function readLegacyFirst(
  annotations: Record<string, string> | null | undefined,
  key: AnnotationKey,
): string | undefined {
  return annotations?.[key.legacy] ?? annotations?.[key.current];
}

export function readTimestamp(annotations: Record<string, string> | null | undefined, key: AnnotationKey): number {
  const times = [annotations?.[key.current], annotations?.[key.legacy]].map((value) => Date.parse(value ?? ""));
  return Math.max(0, ...times.filter((time) => !Number.isNaN(time)));
}

export function annotationValues(key: AnnotationKey, value: string): Record<string, string> {
  return { [key.current]: value, [key.legacy]: value };
}

export function annotationRemoval(key: AnnotationKey): Record<string, null> {
  return { [key.current]: null, [key.legacy]: null };
}

const mirroredAnnotations = [
  ownerAnnotation,
  ownerSubAnnotation,
  ownerNameAnnotation,
  lastActiveAnnotation,
  nextTaskAnnotation,
  templateAnnotation,
];

export function missingCurrentAnnotations(
  annotations: Record<string, string> | null | undefined,
): Record<string, string> {
  const missing: Record<string, string> = {};
  for (const key of mirroredAnnotations) {
    const legacy = annotations?.[key.legacy];
    if (legacy !== undefined && annotations?.[key.current] === undefined) missing[key.current] = legacy;
  }
  return missing;
}

export function annotationChange(key: AnnotationKey, value: string | null): Record<string, string | null> {
  return value === null ? annotationRemoval(key) : annotationValues(key, value);
}

export function templateMatches(annotations: Record<string, string> | null | undefined, hash: string): boolean {
  return annotations?.[templateAnnotation.current] === hash && annotations?.[templateAnnotation.legacy] === hash;
}

export const computerSpecAnnotation = "polen.dev/computer-spec";
export const workVolumeName = "work";

export type ComputerShape = {
  workbenchImage?: string;
  networkProfile?: string;
  workDiskGi?: number;
  slots?: boolean;
};

export const slotContainers = { a: "engine", b: "engine-b" } as const;
export const slotImageAnnotations = { a: "polen.dev/slot-a-image-at", b: "polen.dev/slot-b-image-at" } as const;
export const shapeAnnotation = "polen.dev/shape";
const slotVariables = new Set(["POLEN_SLOT", "POLEN_PEER_PORT"]);
const slotVolume = "engine-b-tmp";

const tokens = {
  computer: "__POLEN_COMPUTER__",
  owner: "__POLEN_OWNER__",
  secret: "__POLEN_SECRET__",
} as const;

const KubernetesObject = z
  .object({
    apiVersion: z.string(),
    kind: z.string(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    spec: z.record(z.string(), z.unknown()),
  })
  .loose();
type KubernetesObject = z.infer<typeof KubernetesObject>;

export type ComputerTemplate = { statefulSet: KubernetesObject; service: KubernetesObject };

export class TemplateError extends Error {}

export function parseComputerTemplate(text: string): ComputerTemplate {
  const documents = parseAllDocuments(text);
  const objects: KubernetesObject[] = [];
  for (const document of documents) {
    if (document.errors.length > 0) throw new TemplateError("invalid_yaml");
    const value: unknown = document.toJS();
    if (value === null || value === undefined) continue;
    const parsed = KubernetesObject.safeParse(value);
    if (!parsed.success) throw new TemplateError("invalid_object");
    objects.push(parsed.data);
  }
  const statefulSet = objects.find((object) => object.kind === "StatefulSet" && object.apiVersion === "apps/v1");
  const service = objects.find((object) => object.kind === "Service" && object.apiVersion === "v1");
  if (!statefulSet || !service || objects.length !== 2) throw new TemplateError("needs_statefulset_and_service");
  return { statefulSet, service };
}

function fill(value: unknown, values: Record<string, string>): unknown {
  if (typeof value === "string") {
    let result = value;
    for (const [token, replacement] of Object.entries(values)) result = result.replaceAll(token, replacement);
    return result;
  }
  if (Array.isArray(value)) return value.map((item) => fill(item, values));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item, values)]));
  }
  return value;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringRecord(value: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(record(value)).filter(([, item]) => typeof item === "string")) as Record<
    string,
    string
  >;
}

export type ComputerResourceNames = {
  resource(computer: string): string;
  computer(resource: string): string;
};

export const ComputerResourcePrefix = z.string().regex(/^[a-z][a-z0-9-]{0,19}-$/);

export function computerResourceNames(prefix: string | null): ComputerResourceNames {
  if (prefix === null || prefix === computerNamePrefix) {
    return { resource: (computer) => computer, computer: (resource) => resource };
  }
  const checked = ComputerResourcePrefix.parse(prefix);
  return {
    resource: (computer) =>
      computer.startsWith(computerNamePrefix) ? `${checked}${computer.slice(computerNamePrefix.length)}` : computer,
    computer: (resource) =>
      resource.startsWith(checked) ? `${computerNamePrefix}${resource.slice(checked.length)}` : resource,
  };
}

export function secretNameFor(computer: string): string {
  return `${computer}-keys`;
}

export function workClaimNameFor(computer: string): string {
  return `${workVolumeName}-${computer}-0`;
}

export function giOfQuantity(quantity: unknown): number | null {
  if (typeof quantity !== "string") return null;
  const match = /^(\d+)(Mi|Gi|Ti)$/.exec(quantity);
  if (!match) return null;
  const amount = Number(match[1]);
  if (match[2] === "Ti") return amount * 1024;
  if (match[2] === "Mi") return Math.ceil(amount / 1024);
  return amount;
}

function withoutSlots(podSpec: Record<string, unknown>): Record<string, unknown> {
  const containers = Array.isArray(podSpec.containers) ? podSpec.containers : [];
  if (!containers.some((container) => record(container).name === slotContainers.b)) return podSpec;
  return {
    ...podSpec,
    containers: containers
      .filter((container) => record(container).name !== slotContainers.b)
      .map((container) => {
        const { args: _args, ...rest } = record(container);
        if (rest.name !== slotContainers.a) return container;
        const env = Array.isArray(rest.env) ? rest.env : [];
        return { ...rest, env: env.filter((variable) => !slotVariables.has(String(record(variable).name))) };
      }),
    ...(Array.isArray(podSpec.volumes)
      ? { volumes: podSpec.volumes.filter((volume) => record(volume).name !== slotVolume) }
      : {}),
  };
}

export function hasSlots(podTemplate: unknown): boolean {
  const { containers } = record(record(podTemplate).spec);
  return Array.isArray(containers) && containers.some((container) => record(container).name === slotContainers.b);
}

export function slotPortsOf(template: ComputerTemplate): Record<SlotName, number> | null {
  const { containers } = record(record(record(template.statefulSet.spec).template).spec);
  if (!Array.isArray(containers)) return null;
  const portOf = (name: string) => {
    const container = record(containers.find((candidate) => record(candidate).name === name));
    const [port] = Array.isArray(container.ports) ? container.ports : [];
    const number = record(port).containerPort;
    return typeof number === "number" ? number : null;
  };
  const [a, b] = [portOf(slotContainers.a), portOf(slotContainers.b)];
  return a !== null && b !== null ? { a, b } : null;
}

export function engineImageOf(podTemplate: unknown): string | null {
  const { containers } = record(record(podTemplate).spec);
  if (!Array.isArray(containers)) return null;
  const image = record(containers.find((container) => record(container).name === slotContainers.a)).image;
  return typeof image === "string" ? image : null;
}

export function shapeHash(statefulSet: Record<string, unknown>, shape: ComputerShape): string {
  const podTemplate = record(podTemplateOf(statefulSet));
  const podSpec = record(podTemplate.spec);
  const containers = Array.isArray(podSpec.containers) ? podSpec.containers : [];
  const replaceable = new Set<unknown>([
    slotContainers.a,
    slotContainers.b,
    ...(shape.workbenchImage ? [] : ["workbench"]),
  ]);
  const imageless = containers.map((container) =>
    replaceable.has(record(container).name) ? { ...record(container), image: null } : container,
  );
  return createHash("sha256")
    .update(JSON.stringify({ ...podTemplate, spec: { ...podSpec, containers: imageless } }))
    .digest("hex")
    .slice(0, 32);
}

function shapedContainers(containers: unknown, shape: ComputerShape): unknown {
  if (!Array.isArray(containers) || !shape.workbenchImage) return containers;
  return containers.map((container) =>
    record(container).name === "workbench" ? { ...record(container), image: shape.workbenchImage } : container,
  );
}

function shapedClaims(claims: unknown, shape: ComputerShape): unknown {
  if (!Array.isArray(claims) || !shape.workDiskGi) return claims;
  const wanted = shape.workDiskGi;
  return claims.map((claim) => {
    const metadata = record(record(claim).metadata);
    if (metadata.name !== workVolumeName) return claim;
    const spec = record(record(claim).spec);
    const resources = record(spec.resources);
    const requests = record(resources.requests);
    const current = giOfQuantity(requests.storage);
    if (current !== null && current >= wanted) return claim;
    return {
      ...record(claim),
      spec: { ...spec, resources: { ...resources, requests: { ...requests, storage: `${wanted}Gi` } } },
    };
  });
}

export function renderComputer(
  template: ComputerTemplate,
  input: { computer: string; resource?: string; owner: string; shape?: ComputerShape },
): { statefulSet: Record<string, unknown>; service: Record<string, unknown> } {
  const shape = input.shape ?? {};
  const resource = input.resource ?? input.computer;
  const values = {
    [tokens.computer]: input.computer,
    [tokens.owner]: input.owner,
    [tokens.secret]: secretNameFor(resource),
  };
  const labels = {
    [computerLabel]: resource,
    [legacyComputerLabel]: resource,
    [managedByLabel]: managedByValue,
  };

  const statefulSet = record(fill(template.statefulSet, values));
  const setMetadata = record(statefulSet.metadata);
  const setSpec = record(statefulSet.spec);
  const podTemplate = record(setSpec.template);
  const podMetadata = record(podTemplate.metadata);
  const podSpec = shape.slots ? record(podTemplate.spec) : withoutSlots(record(podTemplate.spec));
  const podLabels = {
    ...stringRecord(podMetadata.labels),
    ...labels,
    ...(shape.networkProfile ? { [networkProfileLabel]: shape.networkProfile } : {}),
  };
  const renderedSet = {
    ...statefulSet,
    metadata: {
      ...setMetadata,
      namespace: undefined,
      name: resource,
      labels: { ...stringRecord(setMetadata.labels), ...labels },
      annotations: { ...stringRecord(setMetadata.annotations), ...annotationValues(ownerAnnotation, input.owner) },
    },
    spec: {
      ...setSpec,
      replicas: 1,
      serviceName: resource,
      selector: { matchLabels: { [legacyComputerLabel]: resource } },
      ...(setSpec.volumeClaimTemplates
        ? { volumeClaimTemplates: shapedClaims(setSpec.volumeClaimTemplates, shape) }
        : {}),
      template: {
        ...podTemplate,
        metadata: { ...podMetadata, labels: podLabels },
        ...(podTemplate.spec ? { spec: { ...podSpec, containers: shapedContainers(podSpec.containers, shape) } } : {}),
      },
    },
  };

  const service = record(fill(template.service, values));
  const serviceMetadata = record(service.metadata);
  const renderedService = {
    ...service,
    metadata: {
      ...serviceMetadata,
      namespace: undefined,
      name: resource,
      labels: { ...stringRecord(serviceMetadata.labels), ...labels },
    },
    spec: { ...record(service.spec), selector: { [legacyComputerLabel]: resource } },
  };

  return { statefulSet: JSON.parse(JSON.stringify(renderedSet)), service: JSON.parse(JSON.stringify(renderedService)) };
}

export function podTemplateOf(statefulSet: Record<string, unknown>): unknown {
  return record(statefulSet.spec).template;
}

export function templateHash(statefulSet: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(podTemplateOf(statefulSet)))
    .digest("hex")
    .slice(0, 32);
}
