import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  AllowEverything,
  AllowEverythingBody,
  CompanyAlwaysAsk,
  QuickAskShortcut,
  defaultQuickAskShortcut,
  sidebarWidthLimits,
  type AllowEverythingCompany,
  type CompanyPolicies,
} from "@polen/shared";
import type { Database } from "../db/client.ts";
import { settings } from "../db/schema.ts";
import { parseJson } from "../http/validation.ts";

const preferenceFields = {
  theme: z.enum(["light", "dark", "system"]),
  motion: z.enum(["system", "reduced", "full"]),
  locale: z.enum(["en", "pt-BR", "auto"]),
  name: z.string().max(60),
  sidebarCollapsed: z.boolean(),
  sidebarWidth: z.number().int().min(sidebarWidthLimits.min).max(sidebarWidthLimits.max),
  autoSwitch: z.boolean(),
  quickAskShortcut: QuickAskShortcut,
};

export const Preferences = z.object({
  theme: preferenceFields.theme.default("system"),
  motion: preferenceFields.motion.default("system"),
  locale: preferenceFields.locale.default("auto"),
  name: preferenceFields.name.default(""),
  sidebarCollapsed: preferenceFields.sidebarCollapsed.default(false),
  sidebarWidth: preferenceFields.sidebarWidth.default(sidebarWidthLimits.initial),
  autoSwitch: preferenceFields.autoSwitch.default(false),
  quickAskShortcut: preferenceFields.quickAskShortcut.default(defaultQuickAskShortcut),
});
export type Preferences = z.infer<typeof Preferences>;

export const PreferencesPatch = z.object(preferenceFields).partial();

export const allowEverythingKey = "allow_everything";

export type CompanyReach = {
  place: () => string | null;
  me: () => Promise<{ policies: CompanyPolicies } | null>;
};

const noCompany: CompanyReach = { place: () => null, me: async () => null };

export async function allowEverythingCompany(company: CompanyReach): Promise<AllowEverythingCompany> {
  if (company.place() === null) return { readable: true, alwaysAsk: [] };
  const me = await company.me().catch(() => null);
  if (!me) return { readable: false, alwaysAsk: [] };
  return {
    readable: true,
    alwaysAsk: CompanyAlwaysAsk.options.filter((ask) => me.policies.alwaysAsk[ask]),
  };
}

export function allowEverythingSource(options: {
  settings: Pick<SettingsService, "read">;
  company: CompanyReach;
}): () => Promise<boolean> {
  return async () => {
    if (!(await options.settings.read(allowEverythingKey, AllowEverything)).on) return false;
    return (await allowEverythingCompany(options.company)).readable;
  };
}

type SettingsListener = (key: string) => void;
type ShortcutApplier = (accelerator: string) => boolean;

export class SettingsService {
  private readonly db: Database;
  private readonly listeners = new Set<SettingsListener>();
  private shortcutApplier: ShortcutApplier | null = null;

  constructor(db: Database) {
    this.db = db;
  }

  setShortcutApplier(applier: ShortcutApplier | null): void {
    this.shortcutApplier = applier;
  }

  applyShortcut(accelerator: string): boolean {
    return this.shortcutApplier ? this.shortcutApplier(accelerator) : true;
  }

  onChange(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async read<T extends z.ZodType>(key: string, schema: T): Promise<z.infer<T>> {
    const row = await this.db.query.settings.findFirst({ where: eq(settings.key, key) });
    const parsed = schema.safeParse(row ? JSON.parse(row.value) : {});
    return parsed.success ? parsed.data : schema.parse({});
  }

  async write(key: string, value: unknown): Promise<void> {
    const serialized = JSON.stringify(value);
    await this.db
      .insert(settings)
      .values({ key, value: serialized })
      .onConflictDoUpdate({ target: settings.key, set: { value: serialized } });
    for (const listener of this.listeners) listener(key);
  }
}

export function settingsRoutes(service: SettingsService, company: CompanyReach = noCompany): Hono {
  const app = new Hono();
  app.get("/preferences", async (c) => c.json({ preferences: await service.read("preferences", Preferences) }));
  app.put("/preferences", async (c) => {
    const current = await service.read("preferences", Preferences);
    const patch = await parseJson(c, PreferencesPatch);
    const shortcut = patch.quickAskShortcut;
    if (shortcut !== undefined && shortcut !== current.quickAskShortcut && !service.applyShortcut(shortcut)) {
      return c.json({ error: "shortcut_taken" }, 409);
    }
    const next = Preferences.parse({ ...current, ...patch });
    await service.write("preferences", next);
    return c.json({ preferences: next });
  });
  const allowEverythingView = async (allowEverything: AllowEverything) => ({
    allowEverything,
    company: await allowEverythingCompany(company),
  });
  app.get("/allow-everything", async (c) =>
    c.json(await allowEverythingView(await service.read(allowEverythingKey, AllowEverything))),
  );
  app.put("/allow-everything", async (c) => {
    const body = await parseJson(c, AllowEverythingBody);
    const current = await service.read(allowEverythingKey, AllowEverything);
    if (current.on === body.on) return c.json(await allowEverythingView(current));
    const next: AllowEverything = { on: body.on, changedAt: new Date().toISOString() };
    await service.write(allowEverythingKey, next);
    return c.json(await allowEverythingView(next));
  });
  return app;
}
