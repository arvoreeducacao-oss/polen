import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterEach, describe, expect, it } from "vitest";
import { maxArtifactDataBytes, type InstalledApp } from "@polen/shared";
import { openDatabase } from "../../../db/client.ts";
import { migrations } from "../../../db/migrations.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactDataStore } from "./data.ts";
import { ArtifactRepository } from "./repository.ts";

let current: TestEngine | null = null;
const folders: string[] = [];

afterEach(() => {
  current?.close();
  current = null;
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const listCode = `export default function Groceries() {
  return <ul><li>Milk</li></ul>;
}`;

async function setup(kind: "react" | "html" | "markdown" = "react") {
  current = await testEngine();
  const db = current.engine.database.db;
  const artifacts = new ArtifactRepository(db);
  const artifact = await artifacts.create({
    conversationId: null,
    projectId: null,
    title: "Groceries",
    kind,
    language: kind === "react" ? "jsx" : null,
    content: kind === "html" ? "<!doctype html><html><head></head><body><ul></ul></body></html>" : listCode,
  });
  const json = async <T>(response: Response | Promise<Response>) => (await (await response).json()) as T;
  const dataUrl = (key: string, id = artifact.id) => `/api/artifacts/${id}/data/${key}`;
  return { ...current, artifacts, artifact, data: new ArtifactDataStore(db), json, dataUrl };
}

describe("artifact data routes", () => {
  it("keep JSON values per artifact and key", async () => {
    const context = await setup();
    const url = context.dataUrl("items");
    expect((await context.get(url)).status).toBe(404);
    expect((await context.send(url, "PUT", { value: [{ name: "Milk", done: false }] })).status).toBe(204);
    expect(await context.json(context.get(url))).toEqual({ value: [{ name: "Milk", done: false }] });
    expect((await context.send(url, "PUT", { value: null })).status).toBe(204);
    expect(await context.json(context.get(url))).toEqual({ value: null });
    expect((await context.send(url, "DELETE")).status).toBe(204);
    expect((await context.get(url)).status).toBe(404);
    expect((await context.send(url, "DELETE")).status).toBe(204);
  });

  it("keep the data through new versions of the artifact", async () => {
    const context = await setup();
    await context.send(context.dataUrl("items"), "PUT", { value: ["Milk"] });
    await context.artifacts.addVersion(context.artifact.id, { content: `${listCode}\n` });
    expect(await context.json(context.get(context.dataUrl("items")))).toEqual({ value: ["Milk"] });
  });

  it("refuse bad keys, bad bodies and artifacts that do not exist", async () => {
    const context = await setup();
    expect((await context.send(context.dataUrl("bad%20key"), "PUT", { value: 1 })).status).toBe(400);
    expect((await context.send(context.dataUrl("k".repeat(129)), "PUT", { value: 1 })).status).toBe(400);
    expect((await context.get(context.dataUrl("bad%20key"))).status).toBe(400);
    expect((await context.send(context.dataUrl("items"), "PUT", {})).status).toBe(400);
    expect((await context.send(context.dataUrl("items"), "PUT", { value: undefined })).status).toBe(400);
    expect((await context.send(context.dataUrl("items", "art_missing"), "PUT", { value: 1 })).status).toBe(404);
    expect((await context.get(context.dataUrl("items", "art_missing"))).status).toBe(404);
    expect((await context.send(context.dataUrl("items", "art_missing"), "DELETE")).status).toBe(404);
  });

  it("hold each value to 64 KB and each artifact to 5 MB", async () => {
    const context = await setup();
    const tooLarge = await context.send(context.dataUrl("items"), "PUT", { value: "x".repeat(70_000) });
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toEqual({ error: "value_too_large" });
    const huge = await context.send(context.dataUrl("items"), "PUT", { value: "x".repeat(300_000) });
    expect(huge.status).toBe(413);
    expect(await huge.json()).toEqual({ error: "too_large" });
    const chunk = "y".repeat(65_000);
    const fits = Math.floor(maxArtifactDataBytes / JSON.stringify(chunk).length);
    for (let index = 0; index < fits; index += 1) {
      expect((await context.data.write(context.artifact.id, `chunk-${index}`, chunk)).ok).toBe(true);
    }
    const full = await context.send(context.dataUrl("one-more"), "PUT", { value: chunk });
    expect(full.status).toBe(413);
    expect(await full.json()).toEqual({ error: "storage_full" });
    expect((await context.send(context.dataUrl("chunk-0"), "PUT", { value: chunk })).status).toBe(204);
    expect((await context.send(context.dataUrl("chunk-0"), "DELETE")).status).toBe(204);
    expect((await context.send(context.dataUrl("one-more"), "PUT", { value: chunk })).status).toBe(204);
  });

  it("keep one artifact's data away from another's", async () => {
    const context = await setup();
    const other = await context.artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Chores",
      kind: "react",
      language: "jsx",
      content: listCode,
    });
    await context.send(context.dataUrl("items"), "PUT", { value: ["Milk"] });
    expect((await context.get(context.dataUrl("items", other.id))).status).toBe(404);
  });

  it("delete the data with the artifact", async () => {
    const context = await setup();
    await context.send(context.dataUrl("items"), "PUT", { value: ["Milk"] });
    expect((await context.send(`/api/artifacts/${context.artifact.id}`, "DELETE")).status).toBe(200);
    expect(await context.data.read(context.artifact.id, "items")).toBeUndefined();
  });

  it("need a session", async () => {
    const context = await setup();
    expect((await context.anonymous(context.dataUrl("items"))).status).toBe(401);
  });

  it("share the data with the installed app of the same artifact, and keep it when the app goes", async () => {
    const context = await setup();
    const installed = await context.send("/api/apps", "POST", {
      artifactId: context.artifact.id,
      name: "Groceries",
      icon: { glyph: "list-checks", color: "#2E6B47" },
    });
    const { app } = (await installed.json()) as { app: InstalledApp };
    const appUrl = `/api/apps/${app.id}/data/items`;
    await context.send(context.dataUrl("items"), "PUT", { value: ["Milk"] });
    expect(await context.json(context.get(appUrl))).toEqual({ value: ["Milk"] });
    expect((await context.send(appUrl, "PUT", { value: ["Milk", "Eggs"] })).status).toBe(204);
    expect(await context.json(context.get(context.dataUrl("items")))).toEqual({ value: ["Milk", "Eggs"] });
    expect((await context.send(appUrl, "PUT", { value: "x".repeat(70_000) })).status).toBe(413);
    expect((await context.send(`/api/apps/${app.id}`, "DELETE")).status).toBe(204);
    expect(await context.json(context.get(context.dataUrl("items")))).toEqual({ value: ["Milk", "Eggs"] });
  });
});

describe("artifact preview storage bridge", () => {
  async function previewOf(context: Awaited<ReturnType<typeof setup>>) {
    const { url } = await context.json<{ url: string }>(
      context.get(`/api/artifacts/${context.artifact.id}/versions/1/preview-url?theme=light`),
    );
    return context.anonymous(url);
  }

  it("give html and react previews storage only, under the same sandbox and with no network", async () => {
    for (const kind of ["react", "html"] as const) {
      const context = await setup(kind);
      const preview = await previewOf(context);
      expect(preview.status).toBe(200);
      const policy = preview.headers.get("content-security-policy") ?? "";
      expect(policy).toContain("sandbox allow-scripts allow-forms allow-modals");
      expect(policy).toContain("connect-src 'none'");
      expect(policy).not.toContain("allow-same-origin");
      const html = await preview.text();
      expect(html).toContain('window, "polen"');
      expect(html).toContain('"storage.set"');
      expect(html).not.toContain('"notify"');
      expect(html).not.toContain('"connectors.call"');
      expect(html).not.toContain('"menuBar.set"');
      context.close();
      current = null;
    }
  });

  it("give no bridge to kinds that cannot run code", async () => {
    const context = await setup("markdown");
    const html = await (await previewOf(context)).text();
    expect(html).not.toContain("polen");
  });
});

describe("artifact data migration", () => {
  it("move the data of installed apps to their artifact", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "polen-artifact-data-"));
    folders.push(dataDir);
    const later = new Set(["work_0005_artifact_data", "apps_0003_data_by_artifact"]);
    const client = createClient({ url: `file:${join(dataDir, "moss.db")}` });
    await client.execute("CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const migration of migrations) {
      if (later.has(migration.id)) continue;
      await client.batch(
        [
          ...migration.statements,
          { sql: "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", args: [migration.id, "2026-11-01"] },
        ],
        "write",
      );
    }
    await client.batch(
      [
        `INSERT INTO apps_installed (id, artifact_id, name, icon_glyph, icon_color, shortcut, created_at, updated_at)
          VALUES ('app_groceries', 'art_groceries', 'Groceries', 'list-checks', '#2E6B47', NULL, '2026-11-01', '2026-11-01')`,
        `INSERT INTO apps_data (app_id, key, value, size, updated_at)
          VALUES ('app_groceries', 'items', '["Milk"]', 8, '2026-11-02')`,
        `INSERT INTO apps_data (app_id, key, value, size, updated_at)
          VALUES ('app_groceries', 'filter', '"open"', 6, '2026-11-03')`,
        `INSERT INTO apps_data (app_id, key, value, size, updated_at)
          VALUES ('app_gone', 'items', '["Stray"]', 9, '2026-11-04')`,
      ],
      "write",
    );
    client.close();

    const handle = await openDatabase({ dataDir });
    try {
      const rows = await handle.client.execute(
        "SELECT artifact_id, key, value, size, updated_at FROM work_artifact_data ORDER BY key",
      );
      expect(rows.rows.map((row) => ({ ...row }))).toEqual([
        { artifact_id: "art_groceries", key: "filter", value: '"open"', size: 6, updated_at: "2026-11-03" },
        { artifact_id: "art_groceries", key: "items", value: '["Milk"]', size: 8, updated_at: "2026-11-02" },
      ]);
      const left = await handle.client.execute("SELECT name FROM sqlite_master WHERE name = 'apps_data'");
      expect(left.rows).toEqual([]);
      expect(await new ArtifactDataStore(handle.db).read("art_groceries", "items")).toEqual(["Milk"]);
    } finally {
      handle.close();
    }
  });

  it("start a new database with the artifact table and without the old one", async () => {
    const handle = await openDatabase({ memory: true });
    try {
      const tables = await handle.client.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('apps_data', 'work_artifact_data')",
      );
      expect(tables.rows.map((row) => row.name)).toEqual(["work_artifact_data"]);
    } finally {
      handle.close();
    }
  });
});
