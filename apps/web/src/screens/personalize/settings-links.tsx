import { type Icon } from "@phosphor-icons/react";
import {
  AppWindowIcon,
  BrainIcon,
  BrowserIcon,
  CpuIcon,
  DatabaseIcon,
  DevicesIcon,
  GearSixIcon,
  LaptopIcon,
  LightningIcon,
  LockKeyIcon,
  PenNibIcon,
  PlugsIcon,
} from "../../components/icons.tsx";
import { thisComputerBrowserPage, thisComputerLinkHost, type SettingsPageId } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { MessageKey } from "@polen/shared/i18n";

export type SettingsLink = {
  page: SettingsPageId;
  to: string;
  label: MessageKey;
  icon: Icon;
  opensThisComputer?: boolean;
};

export const customizeLinks: SettingsLink[] = [
  { page: "connectors", to: "/settings/connectors", label: "settings.connectors", icon: PlugsIcon },
  { page: "secrets", to: "/settings/secrets", label: "settings.vault", icon: LockKeyIcon },
  { page: "skills", to: "/settings/skills", label: "settings.skills", icon: LightningIcon },
  { page: "memory", to: "/settings/memory", label: "settings.memory", icon: BrainIcon },
  { page: "instructions", to: "/settings/instructions", label: "prefs.instructions", icon: PenNibIcon },
];

const settingsLinks: SettingsLink[] = [
  { page: "ai", to: "/settings/ai", label: "settings.ai", icon: CpuIcon },
  { page: "data", to: "/settings/data", label: "prefs.data", icon: DatabaseIcon },
  { page: "devices", to: "/settings/devices", label: "devices.title", icon: DevicesIcon },
  { page: "general", to: "/settings/general", label: "settings.general", icon: GearSixIcon },
];

const installedAppsLink: SettingsLink = {
  page: "apps",
  to: "/settings/apps",
  label: "apps.settings.title",
  icon: AppWindowIcon,
};

const thisMacLink: SettingsLink = {
  page: "this_computer",
  to: "/settings/this-mac",
  label: "executor.thisMac.title",
  icon: LaptopIcon,
};

const userBrowserLink: SettingsLink = {
  page: "your_browser",
  to: "/settings/browser",
  label: "code.userBrowser.title",
  icon: BrowserIcon,
};

const thisComputerLink = `${brand.slug}://${thisComputerLinkHost}`;

const thisComputerLinks: SettingsLink[] = [
  { ...thisMacLink, to: thisComputerLink, opensThisComputer: true },
  { ...userBrowserLink, to: `${thisComputerLink}/${thisComputerBrowserPage}`, opensThisComputer: true },
];

const allLinks = [...customizeLinks, ...settingsLinks, installedAppsLink, thisMacLink, userBrowserLink];

function thisComputerLinksFor(mode: "local" | "server" | undefined, desktop: boolean): SettingsLink[] {
  if (mode === "local") return [thisMacLink, userBrowserLink];
  if (mode === "server") return desktop ? thisComputerLinks : [userBrowserLink];
  return [];
}

export function settingsLinksFor(mode: "local" | "server" | undefined, desktop: boolean): SettingsLink[] {
  const head = settingsLinks.slice(0, 3);
  const tail = settingsLinks.slice(3);
  return [...head, ...(desktop ? [installedAppsLink] : []), ...thisComputerLinksFor(mode, desktop), ...tail];
}

export function settingsPageLink(
  page: SettingsPageId,
  mode: "local" | "server" | undefined,
  desktop: boolean,
): SettingsLink | null {
  return [...customizeLinks, ...settingsLinksFor(mode, desktop)].find((link) => link.page === page) ?? null;
}

export function settingsPageLabel(page: SettingsPageId): MessageKey {
  return allLinks.find((link) => link.page === page)?.label ?? "settings.title";
}
