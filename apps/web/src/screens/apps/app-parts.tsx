import { DotsThreeOutlineIcon, type Icon } from "@phosphor-icons/react";
import {
  AppWindowIcon,
  BellIcon,
  CalculatorIcon,
  CalendarBlankIcon,
  ChartBarIcon,
  KanbanIcon,
  KeyboardIcon,
  ListChecksIcon,
  PushPinIcon,
  TimerIcon,
} from "../../components/icons.tsx";
import { defaultAppGlyph, type AppGlyph, type AppIcon, type AppPermission, type InstalledApp } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { desktopSystem, keyboardPlatform, type KeyboardPlatform } from "../../lib/keyboard.ts";

export const appColors = [
  { name: "green", hex: "#2E6B47" },
  { name: "blue", hex: "#2E4B7C" },
  { name: "orange", hex: "#A8592B" },
  { name: "plum", hex: "#6B4170" },
  { name: "slate", hex: "#46525A" },
  { name: "gold", hex: "#9A7518" },
] as const;

export const defaultAppIcon: AppIcon = { glyph: defaultAppGlyph, color: appColors[0].hex };

const glyphIcons: Record<AppGlyph, Icon> = {
  "app-window": AppWindowIcon,
  "list-checks": ListChecksIcon,
  calculator: CalculatorIcon,
  timer: TimerIcon,
  "chart-bar": ChartBarIcon,
  calendar: CalendarBlankIcon,
  bell: BellIcon,
  kanban: KanbanIcon,
};

export function GlyphIcon({ glyph, size }: { glyph: AppGlyph; size: number }) {
  const Glyph = glyphIcons[glyph];
  return <Glyph size={size} />;
}

export function AppTile({ icon, size = 36 }: { icon: AppIcon; size?: number }) {
  return (
    <span
      className="app-tile"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.25), backgroundColor: icon.color }}
      aria-hidden="true"
    >
      <GlyphIcon glyph={icon.glyph} size={Math.round(size * 0.52)} />
    </span>
  );
}

const permissionIcons: Record<AppPermission, Icon> = {
  notifications: BellIcon,
  menu_bar: DotsThreeOutlineIcon,
  global_shortcut: KeyboardIcon,
  always_on_top: PushPinIcon,
};

export function PermissionIcon({ permission, size = 16 }: { permission: AppPermission; size?: number }) {
  const Permission = permissionIcons[permission];
  return <Permission size={size} aria-hidden="true" />;
}

const macKeys: Record<string, string> = {
  CommandOrControl: "⌘",
  CmdOrCtrl: "⌘",
  Command: "⌘",
  Cmd: "⌘",
  Super: "⌘",
  Meta: "⌘",
  Control: "⌃",
  Ctrl: "⌃",
  Alt: "⌥",
  Option: "⌥",
  AltGr: "⌥",
  Shift: "⇧",
  Plus: "+",
  Space: "Space",
};

const otherKeys: Record<string, string> = {
  CommandOrControl: "Ctrl",
  CmdOrCtrl: "Ctrl",
  Command: "Super",
  Cmd: "Super",
  Meta: "Super",
  Control: "Ctrl",
  Option: "Alt",
  Plus: "+",
};

export function acceleratorText(accelerator: string, platform: KeyboardPlatform = keyboardPlatform()): string {
  const parts = accelerator.split("+");
  return platform === "mac"
    ? parts.map((part) => macKeys[part] ?? part).join("")
    : parts.map((part) => otherKeys[part] ?? part).join("+");
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function usesTray(): boolean {
  const system = desktopSystem();
  return system === "windows" || system === "linux";
}

export function permissionLabel(permission: AppPermission, app: Pick<InstalledApp, "shortcut"> | null, t: Translate) {
  if (permission === "global_shortcut" && app?.shortcut) {
    return t("apps.permission.shortcutKeys", { keys: acceleratorText(app.shortcut) });
  }
  if (permission === "menu_bar" && usesTray()) return t("apps.permission.menu_barTray");
  return t(`apps.permission.${permission}`);
}

export function permissionHelp(permission: AppPermission, t: Translate): string {
  if (permission === "menu_bar" && usesTray()) return t("apps.permissionHelp.menu_barTray");
  return t(`apps.permissionHelp.${permission}`);
}

export function permissionAsk(permission: AppPermission, app: string, t: Translate): string {
  if (permission === "menu_bar" && usesTray()) return t("apps.ask.menu_barTray", { app });
  return t(`apps.ask.${permission}`, { app });
}

export function unavailableText(permission: Exclude<AppPermission, "notifications">, t: Translate): string {
  return t(`apps.unavailable.${permission}`);
}

export function whereAppsLive(t: Translate): { install: string; settings: string } {
  const system = desktopSystem();
  if (system === "windows")
    return { install: t("apps.install.whereWindows"), settings: t("apps.settings.whereWindows") };
  if (system === "linux") return { install: t("apps.install.whereLinux"), settings: t("apps.settings.whereLinux") };
  return { install: t("apps.install.whereMac"), settings: t("apps.settings.whereMac") };
}
