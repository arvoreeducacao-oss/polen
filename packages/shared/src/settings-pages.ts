import { z } from "zod";

export const openSettingsToolName = "open_settings";

export const SettingsPageId = z.enum([
  "connectors",
  "secrets",
  "skills",
  "memory",
  "instructions",
  "ai",
  "data",
  "devices",
  "apps",
  "this_computer",
  "your_browser",
  "general",
]);
export type SettingsPageId = z.infer<typeof SettingsPageId>;

export const desktopOnlySettingsPages: ReadonlySet<SettingsPageId> = new Set(["apps", "this_computer", "your_browser"]);

export const OpenSettingsInput = z.object({ page: SettingsPageId });
export type OpenSettingsInput = z.infer<typeof OpenSettingsInput>;
