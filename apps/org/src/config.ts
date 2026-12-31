import { z } from "zod";
import { parseIdentityKey } from "@polen/identity";
import {
  AgentDiskGi,
  ComputerChoiceKey,
  MailLocale,
  ServiceAddress,
  maxAgentDiskGi,
  type AgentComputerChoices,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { ColmeiaSettings } from "./colmeia-directory.ts";
import type { PostHogFlagsConfig } from "./feature-flags.ts";

const Env = z.object({
  POLEN_ORG_HOST: z.string().default("0.0.0.0"),
  POLEN_ORG_PORT: z.coerce.number().int().min(0).max(65535).default(8091),
  POLEN_ORG_KEYS_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  POLEN_ORG_DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
  POLEN_ORG_DATABASE_IAM_AUTH: z.enum(["true", "false"]).default("false"),
  POLEN_ALLOWED_DOMAINS: z.string().min(1),
  POLEN_ORG_GATEWAY_URL: z.url({ protocol: /^https?$/ }),
  POLEN_ORG_ADMINS: z.string().default(""),
  POLEN_ORG_COMPANY_NAME: z.string().trim().min(1).max(120).optional(),
  POLEN_ORG_INTERNAL_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_ORG_DRIVE_URL: z.url({ protocol: /^https?$/ }).optional(),
  POLEN_ORG_PUBLIC_URL: ServiceAddress.optional(),
  POLEN_ORG_COLMEIA_GROUP_PREFIX: z.string().max(40).optional(),
  POLEN_ORG_SMTP_HOST: z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9.-]{1,253}$/)]).optional(),
  POLEN_ORG_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  POLEN_ORG_SMTP_USER: z.string().trim().min(1).max(320).optional(),
  POLEN_ORG_SMTP_TLS: z.enum(["starttls", "implicit"]).optional(),
  POLEN_ORG_MAIL_FROM: z.email().max(320).optional(),
  POLEN_ORG_MAIL_LANGUAGE: MailLocale.default("en"),
  POLEN_ORG_PHONE_NOTICES_URL: z.union([z.literal(""), z.url({ protocol: /^https?$/ })]).optional(),
  POLEN_ORG_PHONE_NOTICES_TOKEN_FILE: z.string().startsWith("/").max(500).optional(),
  POLEN_ORG_PHONE_APP_NAME: z.string().trim().max(40).optional(),
  POLEN_ORG_AGENTS_DOMAIN: z.string().optional(),
  POLEN_ORG_LANGFUSE_URL: z.union([z.literal(""), ServiceAddress]).optional(),
  POLEN_ORG_LANGFUSE_PUBLIC_KEY: z.string().trim().max(200).optional(),
  POLEN_ORG_POSTHOG_URL: z.union([z.literal(""), ServiceAddress]).optional(),
  POLEN_ORG_POSTHOG_KEY: z.string().trim().max(200).optional(),
  POLEN_ORG_AGENT_IMAGES: z.string().default(""),
  POLEN_ORG_NETWORK_PROFILES: z.string().default(""),
  POLEN_ORG_AGENT_DISK: z.string().trim().optional(),
  POLEN_ORG_AGENT_MAX_DISK_GI: z.coerce.number().int().min(1).max(maxAgentDiskGi).default(500),
});

export type OrgMailConfig = {
  host: string;
  port: number;
  security: "starttls" | "implicit";
  user: string | null;
  from: string;
  locale: MailLocale;
};

const Domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

export type OrgConfig = {
  host: string;
  port: number;
  keysPort: number | null;
  databaseUrl: string;
  databaseIamAuth: boolean;
  allowedDomains: string[];
  gatewayUrl: string;
  fixedAdmins: string[];
  companyName: string;
  internalUrl: string | null;
  driveUrl: string | null;
  publicUrl: string | null;
  locale: MailLocale;
  mail: OrgMailConfig | null;
  phoneNotices: OrgPhoneNoticesConfig | null;
  agentsDomain: string | null;
  langfuse: OrgLangfuseConfig | null;
  featureFlags: PostHogFlagsConfig | null;
  computerChoices: AgentComputerChoices;
  colmeia: { groupPrefix: string };
};

export type OrgPhoneNoticesConfig = { url: string; tokenFile: string; publicUrl: string; appName: string | null };

export type OrgLangfuseConfig = { url: string; publicKey: string };

export class OrgConfigError extends Error {
  constructor(problem: string) {
    super(`Organization service configuration: ${problem}`);
  }
}

function parseList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseDomains(value: string): string[] {
  const domains = parseList(value).map((domain) => {
    const checked = Domain.safeParse(domain);
    if (!checked.success) throw new OrgConfigError("POLEN_ALLOWED_DOMAINS");
    return checked.data;
  });
  if (domains.length === 0) throw new OrgConfigError("POLEN_ALLOWED_DOMAINS");
  return domains;
}

function parseAdmins(value: string, domains: readonly string[]): string[] {
  return parseList(value).map((email) => {
    const checked = z.email().safeParse(email.toLowerCase());
    if (!checked.success) throw new OrgConfigError("POLEN_ORG_ADMINS");
    if (!domains.includes(checked.data.slice(checked.data.lastIndexOf("@") + 1))) {
      throw new OrgConfigError("POLEN_ORG_ADMINS must be in POLEN_ALLOWED_DOMAINS");
    }
    return checked.data;
  });
}

function parseAgentsDomain(value: string | undefined, domains: readonly string[]): string | null {
  if (!value?.trim()) return null;
  const checked = Domain.safeParse(value);
  if (!checked.success) throw new OrgConfigError("POLEN_ORG_AGENTS_DOMAIN");
  if (domains.includes(checked.data)) {
    throw new OrgConfigError("POLEN_ORG_AGENTS_DOMAIN must not be one of POLEN_ALLOWED_DOMAINS");
  }
  return checked.data;
}

function parseChoiceKeys(value: string, name: string): string[] {
  const keys = parseList(value).map((key) => {
    const checked = ComputerChoiceKey.safeParse(key);
    if (!checked.success) throw new OrgConfigError(name);
    return checked.data;
  });
  return [...new Set(keys)];
}

export function diskGiOf(quantity: string | undefined): number | null {
  const match = /^(\d+)(Mi|Gi|Ti)$/.exec(quantity ?? "");
  if (!match) return null;
  const amount = Number(match[1]);
  const gi = match[2] === "Ti" ? amount * 1024 : match[2] === "Mi" ? Math.ceil(amount / 1024) : amount;
  const checked = AgentDiskGi.safeParse(gi);
  return checked.success ? checked.data : null;
}

function parseComputerChoices(values: z.infer<typeof Env>): AgentComputerChoices {
  return {
    images: parseChoiceKeys(values.POLEN_ORG_AGENT_IMAGES, "POLEN_ORG_AGENT_IMAGES"),
    networkProfiles: parseChoiceKeys(values.POLEN_ORG_NETWORK_PROFILES, "POLEN_ORG_NETWORK_PROFILES"),
    defaultDiskGi: diskGiOf(values.POLEN_ORG_AGENT_DISK),
    maxDiskGi: values.POLEN_ORG_AGENT_MAX_DISK_GI,
  };
}

function parseLangfuse(values: z.infer<typeof Env>): OrgLangfuseConfig | null {
  const url = values.POLEN_ORG_LANGFUSE_URL || null;
  const publicKey = values.POLEN_ORG_LANGFUSE_PUBLIC_KEY || null;
  if (!url && !publicKey) return null;
  if (!url || !publicKey) {
    throw new OrgConfigError("POLEN_ORG_LANGFUSE_URL and POLEN_ORG_LANGFUSE_PUBLIC_KEY are set together");
  }
  return { url: new URL(url).origin, publicKey };
}

function parsePostHog(values: z.infer<typeof Env>): PostHogFlagsConfig | null {
  const url = values.POLEN_ORG_POSTHOG_URL || null;
  const projectKey = values.POLEN_ORG_POSTHOG_KEY || null;
  if (!url && !projectKey) return null;
  if (!url || !projectKey) {
    throw new OrgConfigError("POLEN_ORG_POSTHOG_URL and POLEN_ORG_POSTHOG_KEY are set together");
  }
  return { url: new URL(url).origin, projectKey };
}

function parseMail(values: z.infer<typeof Env>, publicUrl: string | null): OrgMailConfig | null {
  const host = values.POLEN_ORG_SMTP_HOST || null;
  if (!host) return null;
  if (!values.POLEN_ORG_MAIL_FROM) throw new OrgConfigError("POLEN_ORG_MAIL_FROM is required with POLEN_ORG_SMTP_HOST");
  if (!publicUrl) throw new OrgConfigError("POLEN_ORG_PUBLIC_URL is required with POLEN_ORG_SMTP_HOST");
  return {
    host,
    port: values.POLEN_ORG_SMTP_PORT,
    security: values.POLEN_ORG_SMTP_TLS ?? (values.POLEN_ORG_SMTP_PORT === 465 ? "implicit" : "starttls"),
    user: values.POLEN_ORG_SMTP_USER ?? null,
    from: values.POLEN_ORG_MAIL_FROM.toLowerCase(),
    locale: values.POLEN_ORG_MAIL_LANGUAGE,
  };
}

function parsePhoneNotices(values: z.infer<typeof Env>, publicUrl: string | null): OrgPhoneNoticesConfig | null {
  const url = values.POLEN_ORG_PHONE_NOTICES_URL || null;
  if (!url) return null;
  const tokenFile = values.POLEN_ORG_PHONE_NOTICES_TOKEN_FILE;
  if (!tokenFile) {
    throw new OrgConfigError("POLEN_ORG_PHONE_NOTICES_TOKEN_FILE is required with POLEN_ORG_PHONE_NOTICES_URL");
  }
  if (!publicUrl) throw new OrgConfigError("POLEN_ORG_PUBLIC_URL is required with POLEN_ORG_PHONE_NOTICES_URL");
  return { url: new URL(url).origin, tokenFile, publicUrl, appName: values.POLEN_ORG_PHONE_APP_NAME || null };
}

export function loadOrgConfig(env: NodeJS.ProcessEnv = process.env): OrgConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new OrgConfigError(parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const values = parsed.data;
  const allowedDomains = parseDomains(values.POLEN_ALLOWED_DOMAINS);
  const publicUrl = values.POLEN_ORG_PUBLIC_URL ? new URL(values.POLEN_ORG_PUBLIC_URL).origin : null;
  return {
    host: values.POLEN_ORG_HOST,
    port: values.POLEN_ORG_PORT,
    keysPort: values.POLEN_ORG_KEYS_PORT ?? null,
    databaseUrl: values.POLEN_ORG_DATABASE_URL,
    databaseIamAuth: values.POLEN_ORG_DATABASE_IAM_AUTH === "true",
    allowedDomains,
    gatewayUrl: new URL(values.POLEN_ORG_GATEWAY_URL).origin,
    fixedAdmins: parseAdmins(values.POLEN_ORG_ADMINS, allowedDomains),
    companyName: values.POLEN_ORG_COMPANY_NAME ?? allowedDomains[0] ?? brand.name,
    internalUrl: values.POLEN_ORG_INTERNAL_URL ? new URL(values.POLEN_ORG_INTERNAL_URL).origin : null,
    driveUrl: values.POLEN_ORG_DRIVE_URL ? new URL(values.POLEN_ORG_DRIVE_URL).origin : null,
    publicUrl,
    locale: values.POLEN_ORG_MAIL_LANGUAGE,
    mail: parseMail(values, publicUrl),
    phoneNotices: parsePhoneNotices(values, publicUrl),
    agentsDomain: parseAgentsDomain(values.POLEN_ORG_AGENTS_DOMAIN, allowedDomains),
    langfuse: parseLangfuse(values),
    featureFlags: parsePostHog(values),
    computerChoices: parseComputerChoices(values),
    colmeia: { groupPrefix: values.POLEN_ORG_COLMEIA_GROUP_PREFIX ?? "" },
  };
}

export function takeOrgMasterKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const value = env.POLEN_ORG_MASTER_KEY;
  delete env.POLEN_ORG_MASTER_KEY;
  if (!value) throw new OrgConfigError("POLEN_ORG_MASTER_KEY");
  try {
    return parseIdentityKey(value);
  } catch {
    throw new OrgConfigError("POLEN_ORG_MASTER_KEY must be base64 with at least 32 bytes");
  }
}

export function takeOrgSecretKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const value = env.POLEN_ORG_SECRET_KEY;
  delete env.POLEN_ORG_SECRET_KEY;
  if (!value) throw new OrgConfigError("POLEN_ORG_SECRET_KEY");
  const key = Buffer.from(value.trim(), "base64");
  if (key.length !== 32) throw new OrgConfigError("POLEN_ORG_SECRET_KEY must be 32 bytes in base64");
  return key;
}

export function takeSmtpPassword(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.POLEN_ORG_SMTP_PASSWORD;
  delete env.POLEN_ORG_SMTP_PASSWORD;
  return value ? value : null;
}

export function takeLangfuseSecretKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.POLEN_ORG_LANGFUSE_SECRET_KEY;
  delete env.POLEN_ORG_LANGFUSE_SECRET_KEY;
  return value?.trim() ? value.trim() : null;
}

export function takeGeminiLiveKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.POLEN_ORG_GEMINI_LIVE_KEY;
  delete env.POLEN_ORG_GEMINI_LIVE_KEY;
  return value?.trim() ? value.trim() : null;
}

export function takeColmeiaApiKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.COLMEIA_API_KEY;
  delete env.COLMEIA_API_KEY;
  return value?.trim() ? value.trim() : null;
}

export function colmeiaSettings(
  config: { groupPrefix: string },
  env: NodeJS.ProcessEnv = process.env,
): ColmeiaSettings {
  const directoryKey = env.COLMEIA_DIRECTORY_KEY;
  delete env.COLMEIA_DIRECTORY_KEY;
  return { directoryKey: directoryKey?.trim() ? directoryKey.trim() : null, groupPrefix: config.groupPrefix };
}
