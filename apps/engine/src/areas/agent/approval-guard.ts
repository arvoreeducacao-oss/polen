import type { ApprovalPlace } from "@polen/shared";
import type { ApprovalRequest } from "../../approvals/service.ts";

const speaksForThePerson =
  /(send|post|reply|respond|accept|rsvp|message|comment|forward|invite|share|publish|announce|react|mention|chat_|dm_)/i;
const cannotBeUndone =
  /(delete|remove|trash|purge|destroy|erase|revoke|approve|reject|authori[sz]e|grant|merge|close|cancel|decline|transfer|pay|refund|unsubscribe|archive_channel|kick)/i;
const draftOnly = /draft/i;
const postsInChannel = /(send|post|reply|message|chat_)/i;
const notAPost = /(invite|share|forward|react|mention|kick|archive)/i;
const recipientKeys = ["to", "cc", "bcc", "recipients", "recipient", "email", "emails"];
const channelKeys = ["channel_id", "channelId", "channel"];
const personKeys = ["user", "user_id", "userId", "users", ...recipientKeys];
const channelIdShape = /^[A-Z0-9]+$/;

function toolOf(scopeKey: string): string | null {
  if (!scopeKey.startsWith("mcp:") && !scopeKey.startsWith("company-mcp:")) return null;
  return scopeKey.slice(scopeKey.lastIndexOf(":") + 1) || null;
}

function inputOf(detail: string): Record<string, unknown> | null {
  try {
    const input: unknown = JSON.parse(detail);
    return input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function addressesIn(value: unknown): string[] {
  if (typeof value === "string") return value.split(/[,;]/).map((entry) => entry.trim().toLowerCase());
  if (Array.isArray(value)) return value.flatMap(addressesIn);
  return [];
}

function onlyToSelf(detail: string, selfAddresses: string[]): boolean {
  if (selfAddresses.length === 0) return false;
  const fields = inputOf(detail);
  if (!fields) return false;
  if (["channel", "channel_id", "channelId", "thread_ts", "user", "user_id"].some((key) => key in fields)) return false;
  const addresses = recipientKeys.flatMap((key) => addressesIn(fields[key])).filter(Boolean);
  const own = new Set(selfAddresses.map((address) => address.toLowerCase()));
  return addresses.length > 0 && addresses.every((address) => own.has(address.replace(/^.*<([^>]+)>.*$/, "$1")));
}

export function agentActionNeedsOk(request: ApprovalRequest, selfAddresses: string[]): boolean {
  if (request.kind !== "tool") return false;
  const tool = toolOf(request.scopeKey);
  if (!tool) return false;
  if (cannotBeUndone.test(tool)) return true;
  if (!speaksForThePerson.test(tool)) return false;
  if (draftOnly.test(tool)) return false;
  return !onlyToSelf(request.detail, selfAddresses);
}

export function postPlaceOf(request: ApprovalRequest): ApprovalPlace | null {
  if (request.kind !== "tool") return null;
  const tool = toolOf(request.scopeKey);
  if (!tool || cannotBeUndone.test(tool) || draftOnly.test(tool)) return null;
  if (!postsInChannel.test(tool) || notAPost.test(tool)) return null;
  const input = inputOf(request.detail);
  if (!input || personKeys.some((key) => key in input)) return null;
  const target = input.target_type === "channel" ? input.target : undefined;
  const raw = [...channelKeys.map((key) => input[key]), target].find((value) => typeof value === "string");
  const channelId = typeof raw === "string" ? raw.trim().replace(/^#/, "") : "";
  if (!channelId || channelId.length > 200) return null;
  const connector = request.scopeKey.slice(0, request.scopeKey.lastIndexOf(":"));
  if (connector.length > 300) return null;
  const named = typeof input.channel_name === "string" ? input.channel_name.trim().replace(/^#/, "") : "";
  const name = named || (channelIdShape.test(channelId) ? null : channelId);
  return {
    connector,
    channelId,
    name: name ? name.slice(0, 200) : null,
  };
}
