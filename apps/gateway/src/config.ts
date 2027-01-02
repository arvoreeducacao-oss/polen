import { existsSync } from "node:fs";
import { z } from "zod";
import { ComputerName, parseIdentityKey } from "@polen/identity";
import { imagePattern, networkNamePattern, type DockerComputerSettings } from "./docker/spec.ts";
import { ComputerResourcePrefix } from "./kubernetes/template.ts";

function legacyPathWhenPresent(current: string, legacy: string): string {
  return existsSync(legacy) ? legacy : current;
}

const Env = z.object({
  POLEN_GATEWAY_HOST: z.string().default("0.0.0.0"),
  POLEN_GATEWAY_PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  POLEN_PUBLIC_ORIGIN: z.url({ protocol: /^https?$/ }),
  POLEN_ALLOWED_DOMAINS: z.string().min(1),
  POLEN_OIDC_ISSUER: z.url({ protocol: /^https?$/ }).default("https://accounts.google.com"),
  POLEN_OIDC_CLIENT_ID: z.string().min(1),
  POLEN_OIDC_APP_CLIENT_IDS: z.string().default(""),
  POLEN_PHONE_APP_USER_AGENT: z.string().trim().max(100).default(""),
  POLEN_OIDC_REQUIRE_HOSTED_DOMAIN: z.enum(["true", "false"]).default("true"),
  POLEN_OIDC_PICTURE_HOSTS: z.string().default("lh3.googleusercontent.com"),
  POLEN_GATEWAY_SESSION_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(168),
  POLEN_COMPUTERS: z.enum(["static", "kubernetes", "local", "docker"]).default("static"),
  POLEN_LOCAL_COMPUTERS: z.string().optional(),
  POLEN_STATIC_COMPUTER_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_STATIC_COMPUTER_NAME: ComputerName.optional(),
  POLEN_COMPUTER_TEMPLATE: z
    .string()
    .min(1)
    .default(legacyPathWhenPresent("/etc/polen/computer.yaml", "/etc/moss/computer.yaml")),
  POLEN_COMPUTER_OPTIONS: z
    .string()
    .min(1)
    .default(legacyPathWhenPresent("/etc/polen/computer-options.json", "/etc/moss/computer-options.json")),
  POLEN_COMPUTER_PORT: z.coerce.number().int().min(1).max(65535).default(4310),
  POLEN_IDLE_MINUTES: z.coerce
    .number()
    .int()
    .min(5)
    .max(7 * 24 * 60)
    .default(30),
  POLEN_KUBERNETES_NAMESPACE: z.string().min(1).optional(),
  POLEN_KUBERNETES_COMPUTER_PREFIX: ComputerResourcePrefix.optional(),
  POLEN_HANDOVER_PEOPLE: z.string().optional(),
  POLEN_DOCKER_SOCKET: z.string().startsWith("/").default("/var/run/docker.sock"),
  POLEN_DOCKER_STATE_DIR: z
    .string()
    .startsWith("/")
    .default(legacyPathWhenPresent("/var/lib/polen-gateway", "/var/lib/moss-gateway")),
  POLEN_DOCKER_COMPUTER_IMAGE: z.string().regex(imagePattern).optional(),
  POLEN_DOCKER_WORKBENCH_IMAGE: z.string().regex(imagePattern).optional(),
  POLEN_DOCKER_NETWORK: z.string().regex(networkNamePattern).optional(),
  POLEN_DOCKER_NETWORK_PROFILES: z.string().optional(),
  POLEN_DOCKER_DEFAULT_NETWORK_PROFILE: z.string().optional(),
  POLEN_DOCKER_GATEWAY_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_DOCKER_GITHUB_CLIENT_ID: z.string().trim().max(200).optional(),
  POLEN_DOCKER_INTERNAL_HOSTS: z.string().trim().max(4000).optional(),
  POLEN_DOCKER_ENGINE_MEMORY_MB: z.coerce.number().int().min(256).max(262_144).default(2048),
  POLEN_DOCKER_WORKBENCH_MEMORY_MB: z.coerce.number().int().min(256).max(262_144).default(4096),
  POLEN_DOCKER_WORKBENCH_PIDS: z.coerce.number().int().min(64).max(65_536).default(2048),
  POLEN_GATEWAY_DRIVE_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_GATEWAY_ROOMS_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_GATEWAY_ORG_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_GATEWAY_FILES_DIRECT: z.enum(["true", "false"]).default("true"),
  POLEN_GATEWAY_EXTENSION_IDS: z.string().default(""),
  POLEN_GATEWAY_WEB_DIR: z.string().min(1).optional(),
  POLEN_VAPID_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{80,100}$/)
    .optional(),
  POLEN_VAPID_SUBJECT: z
    .string()
    .regex(/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/)
    .optional(),
});

const Domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

export type GatewaySecrets = {
  oidcClientSecret: string;
  sessionKey: Buffer;
  identityMasterKey: Buffer;
  driveMasterKey: Buffer | null;
  orgMasterKey: Buffer | null;
  vapidPrivateKey: string | null;
};

export type GatewayConfig = {
  host: string;
  port: number;
  publicOrigin: string;
  secure: boolean;
  allowedDomains: string[];
  oidc: {
    issuer: string;
    clientId: string;
    requireHostedDomain: boolean;
    pictureHosts: string[];
    appClientIds?: string[];
  };
  phoneAppUserAgent?: string | null;
  sessionSeconds: number;
  push: { publicKey: string; subject: string } | null;
  computers:
    | { kind: "static"; url: string; name: string }
    | { kind: "local"; people: LocalComputer[] }
    | {
        kind: "kubernetes";
        templatePath: string;
        optionsPath: string;
        port: number;
        idleSeconds: number;
        namespace: string | null;
        resourcePrefix: string | null;
        handoverPeople: string[] | null;
      }
    | {
        kind: "docker";
        socketPath: string;
        stateDir: string;
        optionsPath: string;
        idleSeconds: number;
        settings: DockerComputerSettings;
      };
  services?: GatewayServices;
  directFiles?: boolean;
  webDir?: string | null;
  extensionIds?: string[];
};

export type GatewayServices = { drive: string | null; org: string | null; rooms?: string | null };

export class GatewayConfigError extends Error {
  constructor(problem: string) {
    super(`Gateway configuration: ${problem}`);
  }
}

function emailsIn(text: string | undefined): string[] | null {
  const emails = (text ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return emails.length > 0 ? emails : null;
}

export function loadGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new GatewayConfigError(parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const values = parsed.data;
  const domains = values.POLEN_ALLOWED_DOMAINS.split(",")
    .map((domain) => domain.trim())
    .filter(Boolean)
    .map((domain) => {
      const checked = Domain.safeParse(domain);
      if (!checked.success) throw new GatewayConfigError("POLEN_ALLOWED_DOMAINS");
      return checked.data;
    });
  if (domains.length === 0) throw new GatewayConfigError("POLEN_ALLOWED_DOMAINS");
  const pictureHosts = values.POLEN_OIDC_PICTURE_HOSTS.split(",")
    .map((host) => host.trim())
    .filter(Boolean)
    .map((host) => {
      const checked = Domain.safeParse(host);
      if (!checked.success) throw new GatewayConfigError("POLEN_OIDC_PICTURE_HOSTS");
      return checked.data;
    });
  const extensionIds = values.POLEN_GATEWAY_EXTENSION_IDS.split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (extensionIds.some((id) => !/^[a-p]{32}$/.test(id))) throw new GatewayConfigError("POLEN_GATEWAY_EXTENSION_IDS");
  const publicOrigin = new URL(values.POLEN_PUBLIC_ORIGIN).origin;
  const services = {
    drive: values.POLEN_GATEWAY_DRIVE_URL ? new URL(values.POLEN_GATEWAY_DRIVE_URL).origin : null,
    org: values.POLEN_GATEWAY_ORG_URL ? new URL(values.POLEN_GATEWAY_ORG_URL).origin : null,
    ...(values.POLEN_GATEWAY_ROOMS_URL ? { rooms: new URL(values.POLEN_GATEWAY_ROOMS_URL).origin } : {}),
  };
  const computers: GatewayConfig["computers"] =
    values.POLEN_COMPUTERS === "docker"
      ? dockerComputers(values, publicOrigin, services)
      : values.POLEN_COMPUTERS === "kubernetes"
        ? {
            kind: "kubernetes",
            templatePath: values.POLEN_COMPUTER_TEMPLATE,
            optionsPath: values.POLEN_COMPUTER_OPTIONS,
            port: values.POLEN_COMPUTER_PORT,
            idleSeconds: values.POLEN_IDLE_MINUTES * 60,
            namespace: values.POLEN_KUBERNETES_NAMESPACE ?? null,
            resourcePrefix: values.POLEN_KUBERNETES_COMPUTER_PREFIX ?? null,
            handoverPeople: emailsIn(values.POLEN_HANDOVER_PEOPLE),
          }
        : values.POLEN_COMPUTERS === "local"
          ? localComputers(values.POLEN_LOCAL_COMPUTERS, values.POLEN_PUBLIC_ORIGIN, values.POLEN_OIDC_ISSUER)
          : staticComputer(values.POLEN_STATIC_COMPUTER_URL, values.POLEN_STATIC_COMPUTER_NAME);
  return {
    host: values.POLEN_GATEWAY_HOST,
    port: values.POLEN_GATEWAY_PORT,
    publicOrigin,
    secure: publicOrigin.startsWith("https:"),
    allowedDomains: domains,
    oidc: {
      issuer: values.POLEN_OIDC_ISSUER.replace(/\/$/, ""),
      clientId: values.POLEN_OIDC_CLIENT_ID,
      requireHostedDomain: values.POLEN_OIDC_REQUIRE_HOSTED_DOMAIN === "true",
      pictureHosts,
      appClientIds: values.POLEN_OIDC_APP_CLIENT_IDS.split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    },
    phoneAppUserAgent: values.POLEN_PHONE_APP_USER_AGENT || null,
    sessionSeconds: values.POLEN_GATEWAY_SESSION_HOURS * 3600,
    push:
      values.POLEN_VAPID_PUBLIC_KEY && values.POLEN_VAPID_SUBJECT
        ? { publicKey: values.POLEN_VAPID_PUBLIC_KEY, subject: values.POLEN_VAPID_SUBJECT }
        : null,
    computers,
    webDir: values.POLEN_GATEWAY_WEB_DIR ?? null,
    services,
    directFiles: values.POLEN_GATEWAY_FILES_DIRECT === "true",
    extensionIds,
  };
}

const ProfileName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);

const NetworkProfiles = z
  .record(ProfileName, z.array(z.string().regex(networkNamePattern)).min(1).max(8))
  .refine((profiles) => Object.keys(profiles).length <= 32);

function dockerProfiles(raw: string | undefined): Record<string, string[]> {
  if (!raw?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new GatewayConfigError("POLEN_DOCKER_NETWORK_PROFILES");
  }
  const profiles = NetworkProfiles.safeParse(parsed);
  if (!profiles.success) throw new GatewayConfigError("POLEN_DOCKER_NETWORK_PROFILES");
  return profiles.data;
}

function dockerComputers(
  values: z.infer<typeof Env>,
  publicOrigin: string,
  services: GatewayServices,
): GatewayConfig["computers"] {
  const missing = [
    ["POLEN_DOCKER_COMPUTER_IMAGE", values.POLEN_DOCKER_COMPUTER_IMAGE],
    ["POLEN_DOCKER_WORKBENCH_IMAGE", values.POLEN_DOCKER_WORKBENCH_IMAGE],
    ["POLEN_DOCKER_NETWORK", values.POLEN_DOCKER_NETWORK],
    ["POLEN_DOCKER_GATEWAY_URL", values.POLEN_DOCKER_GATEWAY_URL],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  const computerImage = values.POLEN_DOCKER_COMPUTER_IMAGE;
  const workbenchImage = values.POLEN_DOCKER_WORKBENCH_IMAGE;
  const network = values.POLEN_DOCKER_NETWORK;
  const gatewayUrl = values.POLEN_DOCKER_GATEWAY_URL;
  if (missing.length > 0 || !computerImage || !workbenchImage || !network || !gatewayUrl) {
    throw new GatewayConfigError(missing.join(", "));
  }
  const profiles = dockerProfiles(values.POLEN_DOCKER_NETWORK_PROFILES);
  if (Object.values(profiles).some((networks) => networks.includes(network))) {
    throw new GatewayConfigError("POLEN_DOCKER_NETWORK_PROFILES");
  }
  const defaultProfile = values.POLEN_DOCKER_DEFAULT_NETWORK_PROFILE?.trim() || null;
  if (defaultProfile !== null && !profiles[defaultProfile]) {
    throw new GatewayConfigError("POLEN_DOCKER_DEFAULT_NETWORK_PROFILE");
  }
  return {
    kind: "docker",
    socketPath: values.POLEN_DOCKER_SOCKET,
    stateDir: values.POLEN_DOCKER_STATE_DIR,
    optionsPath: values.POLEN_COMPUTER_OPTIONS,
    idleSeconds: values.POLEN_IDLE_MINUTES * 60,
    settings: {
      computerImage,
      workbenchImage,
      port: values.POLEN_COMPUTER_PORT,
      publicOrigin,
      gatewayUrl: new URL(gatewayUrl).origin,
      driveUrl: services.drive,
      ...(services.rooms ? { roomsUrl: services.rooms } : {}),
      orgUrl: services.org,
      githubClientId: values.POLEN_DOCKER_GITHUB_CLIENT_ID || null,
      internalHosts: values.POLEN_DOCKER_INTERNAL_HOSTS || null,
      network,
      profiles,
      defaultProfile,
      engineMemoryBytes: values.POLEN_DOCKER_ENGINE_MEMORY_MB * 1024 * 1024,
      workbenchMemoryBytes: values.POLEN_DOCKER_WORKBENCH_MEMORY_MB * 1024 * 1024,
      workbenchPids: values.POLEN_DOCKER_WORKBENCH_PIDS,
    },
  };
}

export const LocalComputer = z
  .object({
    email: z.email().max(320),
    sub: z.string().min(1).max(255).optional(),
    name: ComputerName,
    url: z.url({ protocol: /^https?$/ }),
    displayName: z.string().max(200).optional(),
  })
  .strict();
export type LocalComputer = z.infer<typeof LocalComputer>;

const LocalComputers = z
  .array(LocalComputer)
  .min(1)
  .max(50)
  .refine((people) => new Set(people.map((person) => person.email.toLowerCase())).size === people.length)
  .refine((people) => new Set(people.map((person) => person.name)).size === people.length);

const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

function onThisMachine(address: string): boolean {
  const url = new URL(address);
  return url.protocol === "http:" && localHosts.has(url.hostname);
}

function localComputers(raw: string | undefined, publicOrigin: string, issuer: string): GatewayConfig["computers"] {
  if (!onThisMachine(publicOrigin)) throw new GatewayConfigError("POLEN_PUBLIC_ORIGIN");
  if (!onThisMachine(issuer)) throw new GatewayConfigError("POLEN_OIDC_ISSUER");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "");
  } catch {
    throw new GatewayConfigError("POLEN_LOCAL_COMPUTERS");
  }
  const people = LocalComputers.safeParse(parsed);
  if (!people.success) throw new GatewayConfigError("POLEN_LOCAL_COMPUTERS");
  return { kind: "local", people: people.data };
}

function staticComputer(url: string | undefined, name: string | undefined): GatewayConfig["computers"] {
  if (!url || !name) throw new GatewayConfigError("POLEN_STATIC_COMPUTER_URL, POLEN_STATIC_COMPUTER_NAME");
  return { kind: "static", url, name };
}

export function takeGatewaySecrets(env: NodeJS.ProcessEnv = process.env): GatewaySecrets {
  const clientSecret = env.POLEN_OIDC_CLIENT_SECRET;
  const sessionKey = env.POLEN_GATEWAY_SESSION_KEY;
  const masterKey = env.POLEN_IDENTITY_MASTER_KEY;
  const vapidPrivateKey = env.POLEN_VAPID_PRIVATE_KEY;
  const driveMasterKey = env.POLEN_DRIVE_MASTER_KEY;
  const orgMasterKey = env.POLEN_ORG_MASTER_KEY;
  delete env.POLEN_VAPID_PRIVATE_KEY;
  delete env.POLEN_DRIVE_MASTER_KEY;
  delete env.POLEN_ORG_MASTER_KEY;
  delete env.POLEN_OIDC_CLIENT_SECRET;
  delete env.POLEN_GATEWAY_SESSION_KEY;
  delete env.POLEN_IDENTITY_MASTER_KEY;
  const missing = [
    ["POLEN_OIDC_CLIENT_SECRET", clientSecret],
    ["POLEN_GATEWAY_SESSION_KEY", sessionKey],
    ["POLEN_IDENTITY_MASTER_KEY", masterKey],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0 || !clientSecret || !sessionKey || !masterKey) {
    throw new GatewayConfigError(missing.join(", "));
  }
  try {
    return {
      oidcClientSecret: clientSecret,
      sessionKey: parseIdentityKey(sessionKey),
      identityMasterKey: parseIdentityKey(masterKey),
      driveMasterKey: driveMasterKey ? parseIdentityKey(driveMasterKey) : null,
      orgMasterKey: orgMasterKey ? parseIdentityKey(orgMasterKey) : null,
      vapidPrivateKey: vapidPrivateKey && /^[A-Za-z0-9_-]{40,50}$/.test(vapidPrivateKey) ? vapidPrivateKey : null,
    };
  } catch {
    throw new GatewayConfigError("keys must be base64 with at least 32 bytes");
  }
}
