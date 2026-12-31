import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type DatabaseHandle } from "../db/client.ts";
import { SettingsService } from "../settings/service.ts";
import { ExecutorClient, executorClientRoutes } from "./client.ts";
import { ExecutorFolders } from "./folders.ts";
import { ExecutorLog } from "./log.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function setup() {
  const handle: DatabaseHandle = await openDatabase({ memory: true });
  const home = realpathSync(mkdtempSync(join(tmpdir(), "polen-home-")));
  cleanups.push(() => {
    handle.close();
    rmSync(home, { recursive: true, force: true });
  });
  mkdirSync(join(home, "code", "billing-api"), { recursive: true });
  writeFileSync(join(home, "code", "notes.txt"), "draft");
  symlinkSync(join(home, "code", "billing-api"), join(home, "billing-link"));
  return { db: handle.db, folders: new ExecutorFolders(handle.db, { home }), home };
}

describe("folders the Mac shares", () => {
  it("keeps the real path of a folder once, whatever way the person names it", async () => {
    const { folders, home } = await setup();

    const added = await folders.add("~/code/billing-api");
    const again = await folders.add(join(home, "billing-link"));

    expect(added).toEqual({
      id: expect.stringMatching(/^fld_/),
      name: "billing-api",
      path: join(home, "code", "billing-api"),
    });
    expect(again).toEqual(added);
    expect(await folders.list()).toEqual([added]);
  });

  it("refuses a missing path, a file, the home folder and anything that holds it", async () => {
    const { folders, home } = await setup();

    await expect(folders.add(join(home, "nowhere"))).rejects.toMatchObject({ code: "folder_missing" });
    await expect(folders.add("code/billing-api")).rejects.toMatchObject({ code: "folder_missing" });
    await expect(folders.add(join(home, "code", "notes.txt"))).rejects.toMatchObject({ code: "folder_not_directory" });
    await expect(folders.add("~")).rejects.toMatchObject({ code: "folder_too_broad" });
    await expect(folders.add("/")).rejects.toMatchObject({ code: "folder_too_broad" });
    expect(await folders.list()).toEqual([]);
  });

  it("scopes a request only to a shared folder or a folder inside it", async () => {
    const { folders, home } = await setup();
    const project = join(home, "code", "billing-api");
    mkdirSync(join(project, "src"));
    await folders.add(project);

    expect(await folders.rootFor(project)).toBe(project);
    expect(await folders.rootFor(join(project, "src"))).toBe(join(project, "src"));
    expect(await folders.rootFor(join(home, "billing-link"))).toBe(project);
    expect(await folders.rootFor(join(home, "code"))).toBeNull();
    expect(await folders.rootFor("relative/path")).toBeNull();
    expect(await folders.rootFor(join(project, "missing"))).toBeNull();
  });

  it("adds, refuses and removes shared folders through the Mac's own API", async () => {
    const { db, folders, home } = await setup();
    const settings = new SettingsService(db);
    const log = new ExecutorLog(db);
    const client = new ExecutorClient({
      link: { deviceConnection: () => null, onLinkChange: () => () => undefined },
      settings,
      log,
      folders,
    });
    const routes = executorClientRoutes(client, log, folders);
    const post = (path: string) =>
      routes.request("/folders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path }),
      });

    const created = await post(join(home, "code", "billing-api"));
    const refused = await post(home);
    const { folder } = (await created.json()) as { folder: { id: string } };
    const removed = await routes.request(`/folders/${folder.id}`, { method: "DELETE" });

    expect(created.status).toBe(201);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toBe("folder_too_broad");
    expect(removed.status).toBe(200);
    expect(await (await routes.request("/folders")).json()).toEqual({ folders: [] });
  });
});
