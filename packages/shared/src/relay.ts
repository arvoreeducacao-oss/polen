import { z } from "zod";
import { Approval, ApprovalDecision } from "./approvals.ts";

export const connectorSignInPath = "/auth/mcp";
export const connectorSignInCallbackPath = `${connectorSignInPath}/callback`;

export const RelayedApproval = Approval.extend({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  title: z.string().max(500),
  detail: z.string().max(20_000),
  source: z.string().max(200),
  incognito: z.boolean().optional(),
});
export type RelayedApproval = z.infer<typeof RelayedApproval>;

export const DesktopMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("approvals"), approvals: z.array(RelayedApproval).max(50) }),
  z.object({ type: z.literal("decided"), id: z.string().max(80), ok: z.boolean() }),
]);
export type DesktopMessage = z.infer<typeof DesktopMessage>;

export const CloudMessage = z.object({ type: z.literal("decide"), id: z.string().max(80), decision: ApprovalDecision });
export type CloudMessage = z.infer<typeof CloudMessage>;

export const DesktopApprovals = z.object({
  id: z.string(),
  name: z.string(),
  approvals: z.array(RelayedApproval),
});
export type DesktopApprovals = z.infer<typeof DesktopApprovals>;

const RelayToken = z
  .string()
  .trim()
  .regex(/^(?:moss1|polen1)\.[a-z0-9-]{1,63}\.dev_[a-z0-9]{16}\.[A-Za-z0-9_-]{43}$/);

const thisMachineHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function secureOrOnThisMachine(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return url.protocol === "https:" || (url.protocol === "http:" && thisMachineHosts.has(url.hostname));
}

export const ServiceAddress = z
  .url({ protocol: /^https?$/ })
  .max(500)
  .refine(secureOrOnThisMachine);

const RelayServerUrl = ServiceAddress;

export const RelayLinkBody = z.object({ serverUrl: RelayServerUrl, token: RelayToken });
export type RelayLinkBody = z.infer<typeof RelayLinkBody>;

export const RelayState = z.enum(["off", "idle", "waking", "connecting", "connected", "refused", "failed"]);
export type RelayState = z.infer<typeof RelayState>;

export const RelayBrowserLinkBody = z.object({ serverUrl: RelayServerUrl });
export type RelayBrowserLinkBody = z.infer<typeof RelayBrowserLinkBody>;

export const RelayBrowserLink = z.object({ url: z.string(), code: z.string(), expiresAt: z.string() });
export type RelayBrowserLink = z.infer<typeof RelayBrowserLink>;

export const RelayLinkTokenResponse = z.object({
  computer: z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/),
  device: z.object({ id: z.string().regex(/^dev_[a-z0-9]{16}$/), name: z.string(), createdAt: z.string() }),
  token: RelayToken,
});
export type RelayLinkTokenResponse = z.infer<typeof RelayLinkTokenResponse>;

export const RelayLinkStatus = z.object({
  linked: z.boolean(),
  serverUrl: z.string().nullable(),
  state: RelayState,
  linking: z.object({ code: z.string(), expiresAt: z.string() }).nullable(),
  browserLinkFailed: z.boolean(),
});
export type RelayLinkStatus = z.infer<typeof RelayLinkStatus>;

export const WebSession = z.object({
  id: z.string().min(1).max(200),
  agent: z.string().max(200),
  os: z.string().max(80).nullable().optional(),
  mobile: z.boolean(),
  createdAt: z.string(),
  lastSeenAt: z.string().nullable(),
  current: z.boolean(),
  notifications: z.boolean(),
});
export type WebSession = z.infer<typeof WebSession>;

export const WebSessionList = z.object({ sessions: z.array(WebSession).max(500) });
