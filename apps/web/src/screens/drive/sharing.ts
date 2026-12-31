import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  companyPrincipal,
  type DriveAccessEntry,
  type DriveAccessList,
  type DriveAccessRequest,
  type DriveItem,
  type DrivePrincipalSummary,
  type DriveRole,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import type { Words } from "../files/folder-line.ts";
import { useCompanyAccount } from "../welcome/account.ts";
import { driveApi, driveKeys, useDriveAccess, useDriveDirectory } from "./api.ts";
import { shareableDriveUrl } from "./share-link.ts";

export const roleLabel: Record<DriveRole, MessageKey> = {
  viewer: "drive.share.role.viewer",
  commenter: "drive.share.role.commenter",
  editor: "drive.share.role.editor",
};

export function rolesFor(item: Pick<DriveItem, "kind">): DriveRole[] {
  return item.kind === "conversation" ? ["viewer", "commenter"] : ["viewer", "commenter", "editor"];
}

export function roleChoices(item: Pick<DriveItem, "kind">, current: DriveRole): DriveRole[] {
  const roles = rolesFor(item);
  return roles.includes(current) ? roles : [...roles, current];
}

export function principalKey(summary: { principal: { kind: string; id: string } }): string {
  return `${summary.principal.kind}:${summary.principal.id}`;
}

export function shareFailure(error: unknown, target?: { agent?: true }): MessageKey {
  const code = error instanceof ApiError ? error.code : "unknown";
  if (target?.agent && code === "forbidden") return "drive.share.agentCap";
  if (code === "unknown_principal") return "drive.share.unknownPrincipal";
  if (code === "forbidden") return "drive.share.forbidden";
  if (code === "last_editor") return "drive.share.lastEditor";
  return "drive.share.failed";
}

export function shareLabel(picked: readonly DrivePrincipalSummary[], { t, plural }: Words): string {
  const only = picked.length === 1 ? picked[0] : undefined;
  return only ? t("drive.share.shareWith", { name: only.name }) : plural("drive.share.shareWithCount", picked.length);
}

export function optionDetail(option: DrivePrincipalSummary, { t, plural }: Words): string {
  if (option.agent) return t("drive.share.agent");
  if (option.principal.kind === "group") return plural("drive.share.groupOf", option.members ?? 0);
  return option.email ?? "";
}

export function entryDetail(entry: DriveAccessEntry, { t, plural }: Words): string {
  if (entry.agent) return t("drive.share.agent");
  if (entry.principal.kind === "group") return plural("drive.share.people", entry.members ?? 0);
  return entry.email ?? "";
}

export function shareOptions(
  found: readonly DrivePrincipalSummary[],
  {
    item,
    list,
    picked,
  }: {
    item: Pick<DriveItem, "kind">;
    list: DriveAccessList | undefined;
    picked: readonly DrivePrincipalSummary[];
  },
): DrivePrincipalSummary[] {
  const taken = new Set([
    ...(list?.entries.filter((entry) => !entry.inheritedFrom).map(principalKey) ?? []),
    ...picked.map(principalKey),
    ...(list?.owner ? [`person:${list.owner.id}`] : []),
  ]);
  return found.filter((option) => !taken.has(principalKey(option)) && (!option.agent || item.kind === "folder"));
}

export function useDebounced(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

export function useSharing(item: DriveItem, open: boolean) {
  const client = useQueryClient();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<DrivePrincipalSummary[]>([]);
  const [role, setRole] = useState<DriveRole>("viewer");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [copied, setCopied] = useState(false);
  const account = useCompanyAccount(open);
  const typed = query.trim();
  const search = useDebounced(typed, 200);
  const access = useDriveAccess(item.id, open);
  const results = useDriveDirectory(search, open);
  const list = access.data;

  const store = (next: DriveAccessList) => {
    client.setQueryData(driveKeys.access(item.id), next);
    void client.invalidateQueries({ queryKey: driveKeys.all, refetchType: "none" });
  };

  const run = async (work: () => Promise<void>, target?: () => DrivePrincipalSummary | undefined) => {
    setBusy(true);
    setFailure(null);
    try {
      await work();
      return true;
    } catch (error) {
      setFailure(shareFailure(error, target?.()));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const share = () => {
    let target: DrivePrincipalSummary | undefined;
    return run(
      async () => {
        for (target of picked) {
          const sent = target;
          store(await driveApi.grant(item.id, sent.principal, role));
          setPicked((current) => current.filter((entry) => principalKey(entry) !== principalKey(sent)));
        }
      },
      () => target,
    );
  };

  const answer = (request: DriveAccessRequest, give: boolean) =>
    run(async () => {
      const allowed = rolesFor(item).includes(request.role) ? request.role : "commenter";
      store(
        give
          ? await driveApi.grant(item.id, { kind: "person", id: request.person.id }, allowed)
          : await driveApi.dismissRequest(item.id, request.person.id),
      );
    });

  const change = (entry: DriveAccessEntry, next: DriveRole | null) =>
    run(
      async () => store(await driveApi.grant(item.id, entry.principal, next)),
      () => entry,
    );

  const changeCompany = (next: DriveRole | null) =>
    run(async () => store(await driveApi.grant(item.id, companyPrincipal, next)));

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareableDriveUrl(item, account.data, window.location.origin));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      return true;
    } catch {
      setFailure("drive.share.copyFailed");
      return false;
    }
  };

  return {
    access,
    list,
    canShare: list?.canShare ?? false,
    query,
    typed,
    setQuery,
    results,
    searching: results.isLoading || search !== typed,
    options: shareOptions(results.data ?? [], { item, list, picked }),
    picked,
    pick: (option: DrivePrincipalSummary) => {
      setPicked((current) => [...current, option]);
      setQuery("");
    },
    unpick: (entry: DrivePrincipalSummary) => setPicked((current) => current.filter((other) => other !== entry)),
    unpickLast: () => setPicked((current) => current.slice(0, -1)),
    unpickAll: () => setPicked([]),
    role,
    setRole,
    busy,
    failure,
    copied,
    share,
    answer,
    change,
    changeCompany,
    copyLink,
  };
}

export type Sharing = ReturnType<typeof useSharing>;
