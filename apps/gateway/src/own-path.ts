import { requestTarget } from "@polen/identity";
import { driveAppAuthorizePath } from "@polen/shared";
import { linkPath } from "./relay/link.ts";

function ownPath(value: string): boolean {
  return value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\");
}

export function safePath(value: string | null | undefined): string {
  if (!value || !ownPath(value)) return "/";
  const target = requestTarget(value);
  return ownPath(target) ? target : "/";
}

const approvalPage = /^\/gateway\/drive\/approvals\/pdw_[A-Za-z0-9_-]{24}$/;

export function safeNext(value: string | null | undefined): string {
  const target = safePath(value);
  if (target.startsWith(`${linkPath}?`) || target.startsWith(`${driveAppAuthorizePath}?`)) return target;
  if (approvalPage.test(target)) return target;
  return target.startsWith("/gateway/") ? "/" : target;
}
