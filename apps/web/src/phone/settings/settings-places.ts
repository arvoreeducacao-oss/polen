import type { SettingsPageId } from "@polen/shared";
import type { SettingsLink } from "../../screens/personalize/settings-links.tsx";

const firstPages: readonly SettingsPageId[] = ["ai", "connectors", "skills", "memory", "instructions", "secrets"];
const otherPages: readonly SettingsPageId[] = ["general", "devices", "data"];

const companyRoot = "/settings/company";
const auditRoot = `${companyRoot}/audit`;

export function settingsGroups(links: readonly SettingsLink[]): SettingsLink[][] {
  const named = (pages: readonly SettingsPageId[]) =>
    pages.flatMap((page) => links.find((link) => link.page === page) ?? []);
  const placed = new Set<SettingsPageId>([...firstPages, ...otherPages]);
  return [named(firstPages), [...named(otherPages), ...links.filter(({ page }) => !placed.has(page))]];
}

export function settingsParent(pathname: string): string {
  if (pathname.startsWith(`${auditRoot}/`)) return auditRoot;
  return pathname.startsWith(`${companyRoot}/`) ? companyRoot : "/settings";
}
