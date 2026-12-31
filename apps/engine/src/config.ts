import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { ComputerName, parseIdentityKey } from "@polen/identity";
import { ServiceAddress } from "@polen/shared";
import { InternalHostsText, type InternalHosts } from "./net/internal-hosts.ts";

export const EngineMode = z.enum(["local", "server"]);
export type EngineMode = z.infer<typeof EngineMode>;

export type ServerConfig = {
  computer: string;
  owner: string;
  publicOrigin: string;
  gatewayUrl?: string;
  workbenchSocket?: string;
  driveUrl?: string;
  roomsUrl?: string;
  orgUrl?: string;
  githubClientId?: string;
  gitProxyPort?: number;
  internalHosts?: InternalHosts;
  identityDirectory?: string;
};

export type EngineConfig = {
  mode: EngineMode;
  dataDir: string;
  host: string;
  port: number;
  webDir: string | null;
  devOrigins: string[];
  server?: ServerConfig;
  workRoot?: string;
  browserExecutable?: string;
  artifactRuntimeDir?: string;
  companyUrl?: string;
};

const EnvSchema = z.object({
  POLEN_MODE: EngineMode.default("local"),
  POLEN_DATA_DIR: z.string().optional(),
  POLEN_HOST: z.string().default("127.0.0.1"),
  POLEN_PORT: z.coerce.number().int().min(0).max(65535).default(4310),
  POLEN_WEB_DIR: z.string().optional(),
  POLEN_DEV_ORIGINS: z.string().optional(),
  POLEN_COMPUTER: ComputerName.optional(),
  POLEN_OWNER: z.email().optional(),
  POLEN_PUBLIC_ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_GATEWAY_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_WORKBENCH_SOCKET: z.string().startsWith("/").max(4096).optional(),
  POLEN_WORK_ROOT: z.string().startsWith("/").max(4096).optional(),
  POLEN_BROWSER_EXECUTABLE: z.string().startsWith("/").max(4096).optional(),
  POLEN_DRIVE_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_DRIVE_ROOMS_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_ORG_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_COMPANY_URL: z.string().optional(),
  POLEN_GITHUB_CLIENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/)
    .optional(),
  POLEN_GIT_PROXY_PORT: z.coerce.number().int().min(1).max(65535).default(4311),
  POLEN_INTERNAL_HOSTS: InternalHostsText.optional(),
  POLEN_WORKLOAD_IDENTITY_DIR: z.string().startsWith("/").max(4096).optional(),
});

export class ServerConfigError extends Error {
  constructor(missing: string[]) {
    super(`Server mode needs ${missing.join(", ")}`);
  }
}

function serverConfig(parsed: z.infer<typeof EnvSchema>): ServerConfig {
  const missing = (["POLEN_COMPUTER", "POLEN_OWNER", "POLEN_PUBLIC_ORIGIN"] as const).filter((name) => !parsed[name]);
  if (missing.length > 0 || !parsed.POLEN_COMPUTER || !parsed.POLEN_OWNER || !parsed.POLEN_PUBLIC_ORIGIN) {
    throw new ServerConfigError(missing);
  }
  return {
    computer: parsed.POLEN_COMPUTER,
    owner: parsed.POLEN_OWNER.toLowerCase(),
    publicOrigin: new URL(parsed.POLEN_PUBLIC_ORIGIN).origin,
    ...(parsed.POLEN_GATEWAY_URL ? { gatewayUrl: new URL(parsed.POLEN_GATEWAY_URL).origin } : {}),
    ...(parsed.POLEN_WORKBENCH_SOCKET ? { workbenchSocket: parsed.POLEN_WORKBENCH_SOCKET } : {}),
    ...(parsed.POLEN_DRIVE_URL ? { driveUrl: new URL(parsed.POLEN_DRIVE_URL).origin } : {}),
    ...(parsed.POLEN_DRIVE_ROOMS_URL ? { roomsUrl: new URL(parsed.POLEN_DRIVE_ROOMS_URL).origin } : {}),
    ...(parsed.POLEN_ORG_URL ? { orgUrl: new URL(parsed.POLEN_ORG_URL).origin } : {}),
    ...(parsed.POLEN_GITHUB_CLIENT_ID ? { githubClientId: parsed.POLEN_GITHUB_CLIENT_ID } : {}),
    gitProxyPort: parsed.POLEN_GIT_PROXY_PORT,
    ...(parsed.POLEN_INTERNAL_HOSTS?.size ? { internalHosts: parsed.POLEN_INTERNAL_HOSTS } : {}),
    ...(parsed.POLEN_WORKLOAD_IDENTITY_DIR ? { identityDirectory: resolve(parsed.POLEN_WORKLOAD_IDENTITY_DIR) } : {}),
  };
}

const CompanyUrl = ServiceAddress;

export function companyUrlFrom(env: NodeJS.ProcessEnv = process.env): { companyUrl?: string } {
  const parsed = CompanyUrl.safeParse(env.POLEN_COMPANY_URL?.trim());
  return parsed.success ? { companyUrl: new URL(parsed.data).origin } : {};
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EngineConfig {
  const parsed = EnvSchema.parse(env);
  return {
    mode: parsed.POLEN_MODE,
    dataDir: resolve(parsed.POLEN_DATA_DIR ?? join(homedir(), ".moss")),
    host: parsed.POLEN_HOST,
    port: parsed.POLEN_PORT,
    webDir: parsed.POLEN_WEB_DIR ? resolve(parsed.POLEN_WEB_DIR) : null,
    devOrigins: parsed.POLEN_DEV_ORIGINS
      ? parsed.POLEN_DEV_ORIGINS.split(",")
          .map((origin) => origin.trim())
          .filter(Boolean)
      : [],
    ...(parsed.POLEN_MODE === "server" ? { server: serverConfig(parsed) } : {}),
    ...(parsed.POLEN_MODE === "server" ? { workRoot: resolve(parsed.POLEN_WORK_ROOT ?? "/work") } : {}),
    ...(parsed.POLEN_BROWSER_EXECUTABLE ? { browserExecutable: parsed.POLEN_BROWSER_EXECUTABLE } : {}),
    ...(parsed.POLEN_MODE === "local" ? companyUrlFrom(env) : {}),
  };
}

export function takeIdentityKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const value = env.POLEN_IDENTITY_KEY;
  delete env.POLEN_IDENTITY_KEY;
  if (!value) return null;
  try {
    return parseIdentityKey(value);
  } catch {
    throw new ServerConfigError(["a POLEN_IDENTITY_KEY of at least 32 bytes"]);
  }
}

export function takeDriveKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const value = env.POLEN_DRIVE_KEY;
  delete env.POLEN_DRIVE_KEY;
  if (!value) return null;
  try {
    return parseIdentityKey(value);
  } catch {
    throw new ServerConfigError(["a POLEN_DRIVE_KEY of at least 32 bytes"]);
  }
}

export function takeOrgKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const value = env.POLEN_ORG_KEY;
  delete env.POLEN_ORG_KEY;
  if (!value) return null;
  try {
    return parseIdentityKey(value);
  } catch {
    throw new ServerConfigError(["a POLEN_ORG_KEY of at least 32 bytes"]);
  }
}

export function takeMasterKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.POLEN_MASTER_KEY;
  delete env.POLEN_MASTER_KEY;
  return value || undefined;
}
