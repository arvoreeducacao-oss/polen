import { z } from "zod";
import { parseIdentityKey } from "@polen/identity";
import type { BlobStoreConfig } from "./blob-store.ts";

const Env = z.object({
  POLEN_DRIVE_HOST: z.string().default("0.0.0.0"),
  POLEN_DRIVE_PORT: z.coerce.number().int().min(0).max(65535).default(8090),
  POLEN_DRIVE_DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
  POLEN_DRIVE_DATABASE_IAM_AUTH: z.enum(["true", "false"]).default("false"),
  POLEN_ALLOWED_DOMAINS: z.string().min(1),
  POLEN_DRIVE_AGENTS_DOMAIN: z.string().optional(),
  POLEN_DRIVE_GATEWAY_URL: z.url({ protocol: /^https?$/ }),
  POLEN_DRIVE_ORG_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_DRIVE_PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_DRIVE_BLOB_DIR: z.string().startsWith("/").optional(),
  POLEN_DRIVE_BLOB_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
    .optional(),
  POLEN_DRIVE_BLOB_PREFIX: z
    .string()
    .regex(/^(?:(?!\.\.?\/)[A-Za-z0-9._-]+\/)*$/)
    .default(""),
  POLEN_DRIVE_BLOB_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_DRIVE_RENDER_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_DRIVE_ROOMS_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_DRIVE_CHROMIUM: z.string().startsWith("/").optional(),
  POLEN_DRIVE_BLOB_REGION: z
    .string()
    .regex(/^[a-z0-9-]{2,32}$/)
    .optional(),
});

const Domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

export type DriveConfig = {
  host: string;
  port: number;
  databaseUrl: string;
  databaseIamAuth: boolean;
  allowedDomains: string[];
  agentsDomain: string | null;
  gatewayUrl: string;
  orgUrl: string | null;
  publicUrl: string | null;
  roomsUrl: string | null;
  blobs: BlobStoreConfig;
  render: DriveRenderConfig;
};

export type DriveRenderConfig =
  { kind: "remote"; url: string } | { kind: "local"; executablePath: string } | { kind: "off" };

function renderConfig(values: z.infer<typeof Env>): DriveRenderConfig {
  if (values.POLEN_DRIVE_RENDER_URL && values.POLEN_DRIVE_CHROMIUM) {
    throw new DriveConfigError("set at most one of POLEN_DRIVE_RENDER_URL or POLEN_DRIVE_CHROMIUM");
  }
  if (values.POLEN_DRIVE_RENDER_URL) return { kind: "remote", url: new URL(values.POLEN_DRIVE_RENDER_URL).origin };
  if (values.POLEN_DRIVE_CHROMIUM) return { kind: "local", executablePath: values.POLEN_DRIVE_CHROMIUM };
  return { kind: "off" };
}

export class DriveConfigError extends Error {
  constructor(problem: string) {
    super(`Drive configuration: ${problem}`);
  }
}

function parseDomains(value: string): string[] {
  const domains = value
    .split(",")
    .map((domain) => domain.trim())
    .filter(Boolean)
    .map((domain) => {
      const checked = Domain.safeParse(domain);
      if (!checked.success) throw new DriveConfigError("POLEN_ALLOWED_DOMAINS");
      return checked.data;
    });
  if (domains.length === 0) throw new DriveConfigError("POLEN_ALLOWED_DOMAINS");
  return domains;
}

function parseAgentsDomain(value: string | undefined, allowedDomains: readonly string[]): string | null {
  if (value === undefined || value.trim() === "") return null;
  const checked = Domain.safeParse(value);
  if (!checked.success || allowedDomains.includes(checked.data))
    throw new DriveConfigError("POLEN_DRIVE_AGENTS_DOMAIN");
  return checked.data;
}

function blobStoreConfig(values: z.infer<typeof Env>): BlobStoreConfig {
  if (values.POLEN_DRIVE_BLOB_DIR && !values.POLEN_DRIVE_BLOB_BUCKET) {
    return { kind: "directory", path: values.POLEN_DRIVE_BLOB_DIR };
  }
  if (values.POLEN_DRIVE_BLOB_BUCKET && !values.POLEN_DRIVE_BLOB_DIR) {
    return {
      kind: "s3",
      bucket: values.POLEN_DRIVE_BLOB_BUCKET,
      prefix: values.POLEN_DRIVE_BLOB_PREFIX,
      endpoint: values.POLEN_DRIVE_BLOB_ENDPOINT ?? null,
      region: values.POLEN_DRIVE_BLOB_REGION ?? null,
    };
  }
  throw new DriveConfigError("set exactly one of POLEN_DRIVE_BLOB_BUCKET or POLEN_DRIVE_BLOB_DIR");
}

export function loadDriveConfig(env: NodeJS.ProcessEnv = process.env): DriveConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new DriveConfigError(parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const values = parsed.data;
  return {
    host: values.POLEN_DRIVE_HOST,
    port: values.POLEN_DRIVE_PORT,
    databaseUrl: values.POLEN_DRIVE_DATABASE_URL,
    databaseIamAuth: values.POLEN_DRIVE_DATABASE_IAM_AUTH === "true",
    allowedDomains: parseDomains(values.POLEN_ALLOWED_DOMAINS),
    agentsDomain: parseAgentsDomain(values.POLEN_DRIVE_AGENTS_DOMAIN, parseDomains(values.POLEN_ALLOWED_DOMAINS)),
    gatewayUrl: new URL(values.POLEN_DRIVE_GATEWAY_URL).origin,
    orgUrl: values.POLEN_DRIVE_ORG_URL ? new URL(values.POLEN_DRIVE_ORG_URL).origin : null,
    publicUrl: values.POLEN_DRIVE_PUBLIC_URL ? new URL(values.POLEN_DRIVE_PUBLIC_URL).origin : null,
    roomsUrl: values.POLEN_DRIVE_ROOMS_URL ? new URL(values.POLEN_DRIVE_ROOMS_URL).origin : null,
    blobs: blobStoreConfig(values),
    render: renderConfig(values),
  };
}

export function takeDriveMasterKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const value = env.POLEN_DRIVE_MASTER_KEY;
  delete env.POLEN_DRIVE_MASTER_KEY;
  if (!value) throw new DriveConfigError("POLEN_DRIVE_MASTER_KEY");
  try {
    return parseIdentityKey(value);
  } catch {
    throw new DriveConfigError("POLEN_DRIVE_MASTER_KEY must be base64 with at least 32 bytes");
  }
}

export function takeDriveOrgKey(orgUrl: string | null, env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const value = env.POLEN_DRIVE_ORG_KEY;
  delete env.POLEN_DRIVE_ORG_KEY;
  if (!orgUrl && !value) return null;
  if (!orgUrl) throw new DriveConfigError("POLEN_DRIVE_ORG_KEY needs POLEN_DRIVE_ORG_URL");
  if (!value) throw new DriveConfigError("POLEN_DRIVE_ORG_URL needs POLEN_DRIVE_ORG_KEY");
  try {
    return parseIdentityKey(value);
  } catch {
    throw new DriveConfigError("POLEN_DRIVE_ORG_KEY must be base64 with at least 32 bytes");
  }
}
