import { and, eq } from "drizzle-orm";
import {
  AppGlyph,
  AppGrantState,
  AppPermission,
  declaredAsks,
  defaultAppGlyph,
  isInstallableArtifactKind,
  type AppGrant,
  type AppIcon,
  type ArtifactSummary,
  type InstalledApp,
} from "@polen/shared";
import type { Database } from "../../db/client.ts";
import { newId, nowIso } from "../../ids.ts";
import type { ArtifactRepository } from "../work/artifacts/repository.ts";
import { appsConnectorRules, appsGrants, appsInstalled } from "./schema.ts";

type AppRow = typeof appsInstalled.$inferSelect;
type GrantRow = typeof appsGrants.$inferSelect;

export type AppArtifacts = Pick<ArtifactRepository, "get" | "version">;

export type LoadedApp = { app: InstalledApp; artifact: ArtifactSummary; content: string };

export type InstallResult =
  | { ok: true; app: InstalledApp }
  | { ok: false; reason: "artifact_not_found" | "not_installable" }
  | { ok: false; reason: "already_installed"; appId: string };

export type DecideResult = { ok: true; app: InstalledApp } | { ok: false; reason: "not_found" | "not_declared" };

export type ShortcutResult =
  { ok: true; app: InstalledApp } | { ok: false; reason: "not_found" | "not_allowed" | "shortcut_taken" };

export type AppShortcutApplier = (appId: string, accelerator: string) => boolean;

export class AppRepository {
  private readonly db: Database;
  private readonly artifacts: AppArtifacts;
  private shortcutApplier: AppShortcutApplier | null = null;

  constructor(db: Database, artifacts: AppArtifacts) {
    this.db = db;
    this.artifacts = artifacts;
  }

  async install(input: { artifactId: string; name: string; icon: AppIcon }): Promise<InstallResult> {
    const artifact = await this.artifacts.get(input.artifactId);
    if (!artifact) return { ok: false, reason: "artifact_not_found" };
    if (!isInstallableArtifactKind(artifact.kind)) return { ok: false, reason: "not_installable" };
    const [existing] = await this.db
      .select({ id: appsInstalled.id })
      .from(appsInstalled)
      .where(eq(appsInstalled.artifactId, artifact.id));
    if (existing) return { ok: false, reason: "already_installed", appId: existing.id };
    const now = nowIso();
    const id = newId("app");
    await this.db.insert(appsInstalled).values({
      id,
      artifactId: artifact.id,
      name: input.name,
      iconGlyph: input.icon.glyph,
      iconColor: input.icon.color,
      shortcut: null,
      grantsVersion: artifact.latestVersion,
      createdAt: now,
      updatedAt: now,
    });
    const loaded = await this.get(id);
    if (!loaded) throw new Error("app_missing");
    return { ok: true, app: loaded.app };
  }

  async list(): Promise<InstalledApp[]> {
    const rows = await this.db.select().from(appsInstalled).orderBy(appsInstalled.createdAt);
    const loaded = await Promise.all(rows.map((row) => this.load(row)));
    return loaded.filter((entry): entry is LoadedApp => entry !== null).map((entry) => entry.app);
  }

  async get(id: string): Promise<LoadedApp | null> {
    const [row] = await this.db.select().from(appsInstalled).where(eq(appsInstalled.id, id));
    return row ? this.load(row) : null;
  }

  async remove(id: string): Promise<boolean> {
    const [row] = await this.db.select({ id: appsInstalled.id }).from(appsInstalled).where(eq(appsInstalled.id, id));
    if (!row) return false;
    await this.purge(id);
    return true;
  }

  async decide(id: string, permission: AppPermission, state: AppGrantState): Promise<DecideResult> {
    const loaded = await this.get(id);
    if (!loaded) return { ok: false, reason: "not_found" };
    if (!loaded.app.asks.includes(permission)) return { ok: false, reason: "not_declared" };
    const decidedAt = nowIso();
    await this.db
      .insert(appsGrants)
      .values({ appId: id, permission, version: loaded.app.version, state, decidedAt })
      .onConflictDoUpdate({
        target: [appsGrants.appId, appsGrants.permission, appsGrants.version],
        set: { state, decidedAt },
      });
    await this.touch(id);
    const updated = await this.get(id);
    return updated ? { ok: true, app: updated.app } : { ok: false, reason: "not_found" };
  }

  setShortcutApplier(applier: AppShortcutApplier | null): void {
    this.shortcutApplier = applier;
  }

  async setShortcut(id: string, accelerator: string | null): Promise<ShortcutResult> {
    const loaded = await this.get(id);
    if (!loaded) return { ok: false, reason: "not_found" };
    if (accelerator !== null) {
      if (!isAllowed(loaded.app, "global_shortcut")) return { ok: false, reason: "not_allowed" };
      const others = await this.list();
      const wanted = accelerator.toLowerCase();
      if (others.some((other) => other.id !== id && other.shortcut?.toLowerCase() === wanted)) {
        return { ok: false, reason: "shortcut_taken" };
      }
      if (this.shortcutApplier && !this.shortcutApplier(id, accelerator))
        return { ok: false, reason: "shortcut_taken" };
    }
    await this.db
      .update(appsInstalled)
      .set({ shortcut: accelerator, updatedAt: nowIso() })
      .where(eq(appsInstalled.id, id));
    const updated = await this.get(id);
    return updated ? { ok: true, app: updated.app } : { ok: false, reason: "not_found" };
  }

  async hasConnectorRule(appId: string, version: number, connectorId: string, tool: string): Promise<boolean> {
    const [row] = await this.db
      .select({ tool: appsConnectorRules.tool })
      .from(appsConnectorRules)
      .where(
        and(
          eq(appsConnectorRules.appId, appId),
          eq(appsConnectorRules.version, version),
          eq(appsConnectorRules.connectorId, connectorId),
          eq(appsConnectorRules.tool, tool),
        ),
      );
    return row !== undefined;
  }

  async connectorRules(
    appId: string,
    version: number,
  ): Promise<{ connectorId: string; tool: string; version: number; decidedAt: string }[]> {
    return this.db
      .select({
        connectorId: appsConnectorRules.connectorId,
        tool: appsConnectorRules.tool,
        version: appsConnectorRules.version,
        decidedAt: appsConnectorRules.decidedAt,
      })
      .from(appsConnectorRules)
      .where(and(eq(appsConnectorRules.appId, appId), eq(appsConnectorRules.version, version)))
      .orderBy(appsConnectorRules.decidedAt);
  }

  async removeConnectorRule(appId: string, version: number, connectorId: string, tool: string): Promise<boolean> {
    const removed = await this.db
      .delete(appsConnectorRules)
      .where(
        and(
          eq(appsConnectorRules.appId, appId),
          eq(appsConnectorRules.version, version),
          eq(appsConnectorRules.connectorId, connectorId),
          eq(appsConnectorRules.tool, tool),
        ),
      )
      .returning({ tool: appsConnectorRules.tool });
    return removed.length > 0;
  }

  async artifactSource(artifactId: string): Promise<{ artifact: ArtifactSummary; content: string } | null> {
    const artifact = await this.artifacts.get(artifactId);
    const latest = artifact ? await this.artifacts.version(artifact.id, artifact.latestVersion) : null;
    return artifact && latest ? { artifact, content: latest.content } : null;
  }

  async addConnectorRule(appId: string, version: number, connectorId: string, tool: string): Promise<void> {
    await this.db
      .insert(appsConnectorRules)
      .values({ appId, version, connectorId, tool, decidedAt: nowIso() })
      .onConflictDoNothing();
  }

  private async load(row: AppRow): Promise<LoadedApp | null> {
    const artifact = await this.artifacts.get(row.artifactId);
    const latest = artifact ? await this.artifacts.version(artifact.id, artifact.latestVersion) : null;
    if (!artifact || !latest) {
      await this.purge(row.id);
      return null;
    }
    const declaration = declaredAsks(latest.content);
    await this.carryGrants(row, latest.version, declaration.asks);
    const grantRows = await this.db
      .select()
      .from(appsGrants)
      .where(and(eq(appsGrants.appId, row.id), eq(appsGrants.version, latest.version)));
    const grants = grantRows.map(toGrant).filter((grant): grant is AppGrant => grant !== null);
    const decided = new Set(grants.map((grant) => grant.permission));
    const app: InstalledApp = {
      id: row.id,
      artifactId: artifact.id,
      name: row.name,
      icon: { glyph: AppGlyph.catch(defaultAppGlyph).parse(row.iconGlyph), color: row.iconColor },
      version: latest.version,
      grants,
      asks: declaration.asks,
      pending: declaration.asks.filter((permission) => !decided.has(permission)),
      connectors: declaration.connectors,
      shortcut: null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    app.shortcut = isAllowed(app, "global_shortcut") ? row.shortcut : null;
    return { app, artifact, content: latest.content };
  }

  private async carryGrants(row: AppRow, version: number, asks: AppPermission[]): Promise<void> {
    const from = row.grantsVersion;
    if (from === version) return;
    if (from !== null && from < version && asks.length > 0) {
      const previous = await this.db
        .select()
        .from(appsGrants)
        .where(and(eq(appsGrants.appId, row.id), eq(appsGrants.version, from)));
      const kept = previous.filter((grant) => asks.some((permission) => permission === grant.permission));
      if (kept.length > 0) {
        await this.db
          .insert(appsGrants)
          .values(kept.map((grant) => ({ ...grant, version })))
          .onConflictDoNothing();
      }
    }
    await this.db.update(appsInstalled).set({ grantsVersion: version }).where(eq(appsInstalled.id, row.id));
  }

  private async purge(id: string): Promise<void> {
    await this.db.delete(appsGrants).where(eq(appsGrants.appId, id));
    await this.db.delete(appsConnectorRules).where(eq(appsConnectorRules.appId, id));
    await this.db.delete(appsInstalled).where(eq(appsInstalled.id, id));
  }

  private async touch(id: string): Promise<void> {
    await this.db.update(appsInstalled).set({ updatedAt: nowIso() }).where(eq(appsInstalled.id, id));
  }
}

export function isAllowed(app: InstalledApp, permission: AppPermission): boolean {
  return (
    app.asks.includes(permission) &&
    app.grants.some((grant) => grant.permission === permission && grant.state === "allowed")
  );
}

function toGrant(row: GrantRow): AppGrant | null {
  const permission = AppPermission.safeParse(row.permission);
  const state = AppGrantState.safeParse(row.state);
  if (!permission.success || !state.success) return null;
  return { permission: permission.data, version: row.version, state: state.data, decidedAt: row.decidedAt };
}
