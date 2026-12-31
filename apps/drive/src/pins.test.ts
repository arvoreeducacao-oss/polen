import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DriveShortcutList, maxDrivePins, type DriveItem } from "@polen/shared";
import { listShortcuts, pinItem, unpinItem } from "./shortcuts.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "mia" | "zed";

let drive: TestDrive;
let clock = new Date("2026-12-16T12:00:00.000Z");

const page = new TextEncoder().encode("<html><body>Quarterly pricing</body></html>");
const pageRef = blobRefOf(page, "index.html", "text/html");
const artifact = { kind: "artifact", artifactKind: "html", language: null, content: pageRef };

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "mia", "zed"], { now: () => clock });
  for (const who of ["ada", "grace", "lin", "mia", "zed"] as const) {
    await drive.personId(who);
    await drive.upload(who, pageRef.sha256, page);
  }
});

afterAll(async () => {
  await drive.close();
});

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

async function create(who: Who, title: string, parentId: string | null = null): Promise<DriveItem> {
  return (await call(who, "POST", "/items", { title, parentId, manifest: artifact })).json as DriveItem;
}

const pin = (who: Who, id: string) => call(who, "PUT", `/shortcuts/pins/${id}`);
const unpin = (who: Who, id: string) => call(who, "DELETE", `/shortcuts/pins/${id}`);
const shortcuts = async (who: Who) => DriveShortcutList.parse((await call(who, "GET", "/shortcuts")).json);
const pinned = async (who: Who) => (await shortcuts(who)).pins.map((entry) => entry.title);
const seedFolders = (ids: string[], owner: string, trashed = false) =>
  drive.database.query(
    `INSERT INTO items (id, kind, title, owner_id, trashed_at, trash_root)
     SELECT id, 'folder', id, $2, CASE WHEN $3::boolean THEN now() END, CASE WHEN $3::boolean THEN id END
     FROM unnest($1::text[]) AS id`,
    [ids, owner, trashed],
  );
const seedPins = (ids: string[], owner: string) =>
  drive.database.query("INSERT INTO item_pins (person_id, item_id) SELECT $1, id FROM unnest($2::text[]) AS id", [
    owner,
    ids,
  ]);
const pinCount = async (owner: string) =>
  Number(
    (
      (await drive.database.query("SELECT count(*)::int AS count FROM item_pins WHERE person_id = $1", [owner]))
        .rows[0] as { count: number }
    ).count,
  );
const tick = (ms = 1000) => {
  clock = new Date(clock.getTime() + ms);
};

describe("pinned Drive items", () => {
  it("pins and unpins for the person alone, oldest first, keeping the first pin time", async () => {
    const pricing = await create("ada", "Pricing 2027");
    const roadmap = await create("ada", "Roadmap");

    expect(await pinned("ada")).toEqual([]);
    const first = await pin("ada", pricing.id);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({
      itemId: pricing.id,
      title: "Pricing 2027",
      kind: "artifact",
      artifactKind: "html",
      owner: true,
      made: false,
      pinnedAt: clock.toISOString(),
    });
    tick();
    await pin("ada", roadmap.id);
    tick();
    const again = await pin("ada", pricing.id);
    expect(again.json).toMatchObject({ pinnedAt: first.json.pinnedAt });
    expect(await pinned("ada")).toEqual(["Pricing 2027", "Roadmap"]);

    expect(await unpin("ada", pricing.id)).toEqual({ status: 200, json: { removed: true } });
    expect(await unpin("ada", pricing.id)).toEqual({ status: 404, json: { error: "not_found" } });
    expect(await pinned("ada")).toEqual(["Roadmap"]);
  });

  it("describes where the item lives and whether the company can open it", async () => {
    const folder = (await call("grace", "POST", "/folders", { title: "Finance", parentId: null })).json as DriveItem;
    const inside = await create("grace", "Budget", folder.id);
    await call("grace", "PUT", `/items/${inside.id}/grants`, {
      principal: { kind: "company", id: "everyone" },
      role: "viewer",
    });

    const pinnedBudget = await pin("grace", inside.id);
    expect(pinnedBudget.json).toMatchObject({ parentId: folder.id, parentTitle: "Finance", company: true });

    await call("grace", "PUT", `/items/${inside.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("lin") },
      role: "viewer",
    });
    const asLin = (await pin("lin", inside.id)).json;
    expect(asLin).toMatchObject({ owner: false, parentId: folder.id, parentTitle: null });
  });

  it("never shows one person's pins to another", async () => {
    const secret = await create("ada", "Ada private pin");
    await pin("ada", secret.id);
    await call("ada", "PUT", `/items/${secret.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "viewer",
    });

    expect(await pinned("grace")).not.toContain("Ada private pin");
    expect((await pin("grace", secret.id)).status).toBe(200);
    await unpin("grace", secret.id);
    expect(await pinned("ada")).toContain("Ada private pin");
    expect(await pinned("grace")).not.toContain("Ada private pin");
  });

  it("refuses to pin an item the person cannot read, and hides it when access ends", async () => {
    const hidden = await create("ada", "Hidden budget");
    expect(await pin("lin", hidden.id)).toEqual({ status: 404, json: { error: "not_found" } });

    const grant = { principal: { kind: "person", id: await drive.personId("lin") } };
    await call("ada", "PUT", `/items/${hidden.id}/grants`, { ...grant, role: "viewer" });
    await pin("lin", hidden.id);
    expect(await pinned("lin")).toContain("Hidden budget");

    await call("ada", "PUT", `/items/${hidden.id}/grants`, { ...grant, role: null });
    expect(await pinned("lin")).not.toContain("Hidden budget");
    await call("ada", "PUT", `/items/${hidden.id}/grants`, { ...grant, role: "viewer" });
    expect(await pinned("lin")).toContain("Hidden budget");
  });

  it("hides a trashed item and brings it back when restored", async () => {
    const draft = await create("grace", "Draft memo");
    await pin("grace", draft.id);
    await call("grace", "POST", "/trash", { itemIds: [draft.id] });
    expect(await pinned("grace")).not.toContain("Draft memo");
    await call("grace", "POST", `/trash/${draft.id}/restore`);
    expect(await pinned("grace")).toContain("Draft memo");
  });

  it("marks what the AI made", async () => {
    const made = (
      await call("grace", "POST", "/items", {
        title: "AI report",
        parentId: null,
        manifest: artifact,
        madeBy: { type: "ai", model: "model-a" },
      })
    ).json as DriveItem;
    expect((await pin("grace", made.id)).json).toMatchObject({ made: true });
  });

  it("rejects a malformed item id", async () => {
    expect((await pin("ada", "x")).status).toBe(404);
    expect((await unpin("ada", "x")).status).toBe(404);
  });

  it("caps the pins of one person, even when many pins arrive together", async () => {
    const owner = await drive.personId("mia");
    const ids = Array.from({ length: maxDrivePins - 1 }, (_, index) => `item_cap_${String(index).padStart(3, "0")}`);
    await seedFolders(ids, owner);
    await seedPins(ids, owner);
    const extras = await Promise.all(["Extra 1", "Extra 2", "Extra 3"].map((title) => create("mia", title)));

    const results = await Promise.all(extras.map((extra) => pin("mia", extra.id)));

    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
    const refused = results.filter((result) => result.status === 413);
    expect(refused).toHaveLength(2);
    expect(refused[0]?.json).toEqual({ error: "storage_full" });
    expect(await pinCount(owner)).toBe(maxDrivePins);
    expect((await shortcuts("mia")).pins).toHaveLength(maxDrivePins);
  });

  it("frees the slots of pins that no longer open when the cap is reached", async () => {
    const owner = await drive.personId("zed");
    const gone = Array.from({ length: maxDrivePins }, (_, index) => `item_gone_${String(index).padStart(3, "0")}`);
    await seedFolders(gone, owner, true);
    await seedPins(gone, owner);
    expect(await pinCount(owner)).toBe(maxDrivePins);

    const fresh = await create("zed", "Fits after cleanup");
    expect((await pin("zed", fresh.id)).status).toBe(200);
    expect(await pinCount(owner)).toBe(1);
  });

  it("refuses agents", async () => {
    const caller = {
      personId: await drive.personId("ada"),
      email: "agent@example.com",
      name: null,
      deviceId: "device_agent_01",
      agent: { configuredBy: "x" },
    };
    const mine = await create("ada", "Not for agents");
    await expect(pinItem(drive.database, caller, mine.id)).rejects.toMatchObject({ code: "forbidden", status: 403 });
    await expect(unpinItem(drive.database, caller, mine.id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(listShortcuts(drive.database, caller)).rejects.toMatchObject({ code: "forbidden" });
  });
});
