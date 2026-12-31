import type { SlackUser } from "./web-api.ts";

export function inCompanyDomain(email: string | null, allowedDomains: readonly string[]): boolean {
  if (!email) return false;
  const address = email.toLowerCase();
  const at = address.lastIndexOf("@");
  return at > 0 && allowedDomains.map((domain) => domain.toLowerCase()).includes(address.slice(at + 1));
}

export type AuthorVerdict = "ok" | "ignored" | "outside" | "not_allowed";

export function authorVerdict(
  user: SlackUser,
  workspace: { teamId: string },
  eventTeamId: string | null,
  allowedDomains: readonly string[],
): AuthorVerdict {
  if (user.bot || user.deleted) return "ignored";
  const outside =
    user.stranger || user.teamId !== workspace.teamId || (eventTeamId !== null && eventTeamId !== workspace.teamId);
  if (outside) return "outside";
  if (user.guest || !inCompanyDomain(user.email, allowedDomains)) return "not_allowed";
  return "ok";
}
