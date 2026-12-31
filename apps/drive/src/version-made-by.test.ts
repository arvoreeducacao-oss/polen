import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, DriveVersion, DriveVersionList } from "@polen/shared";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;

const deckBytes = (title: string) => new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, title }));
const deckManifest = (title: string) => ({
  kind: "artifact",
  artifactKind: "presentation",
  language: null,
  content: blobRefOf(deckBytes(title), "q3-kickoff-deck.json", "application/json"),
});

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"]);
  for (const title of ["Draft", "Shorter", "Final"]) {
    await drive.upload("ada", deckManifest(title).content.sha256, deckBytes(title));
  }
});

afterAll(async () => {
  await drive.close();
});

describe("who made each version", () => {
  it("accepts an editable kind and keeps that the AI made the first version", async () => {
    const created = await drive.call("ada", "POST", "/items", {
      title: "Q3 kickoff deck",
      parentId: null,
      manifest: deckManifest("Draft"),
      madeBy: { type: "ai", model: "claude-sonnet-5-5" },
    });
    expect(created.status).toBe(201);
    const deck = created.json as DriveItem;
    const first = (await drive.call("ada", "GET", `/items/${deck.id}/versions/1`)).json as DriveVersion;
    expect(first.madeBy).toEqual({ type: "ai", model: "claude-sonnet-5-5" });
    expect(first.manifest).toEqual(deckManifest("Draft"));
    const audit = await drive.database.query(
      "SELECT details FROM audit_events WHERE action = 'item.created' AND item_id = $1",
      [deck.id],
    );
    expect(audit.rows[0]?.details).toEqual({ kind: "artifact", madeBy: "ai", model: "claude-sonnet-5-5" });
  });

  it("records a person when the version says nothing, and lists both", async () => {
    const deck = (
      await drive.call("ada", "POST", "/items", {
        title: "Board deck",
        parentId: null,
        manifest: deckManifest("Draft"),
      })
    ).json as DriveItem;
    await drive.call("ada", "POST", `/items/${deck.id}/versions`, {
      baseVersion: 1,
      manifest: deckManifest("Shorter"),
      madeBy: { type: "ai", model: "gpt-5.5" },
    });
    await drive.call("ada", "POST", `/items/${deck.id}/versions`, { baseVersion: 2, manifest: deckManifest("Final") });
    const list = (await drive.call("ada", "GET", `/items/${deck.id}/versions`)).json as DriveVersionList;
    expect(list.versions.map((version) => [version.number, version.madeBy])).toEqual([
      [3, { type: "person" }],
      [2, { type: "ai", model: "gpt-5.5" }],
      [1, { type: "person" }],
    ]);
    const audit = await drive.database.query(
      "SELECT details FROM audit_events WHERE action = 'item.version_added' AND item_id = $1 ORDER BY seq",
      [deck.id],
    );
    expect(audit.rows.map((row) => row.details)).toEqual([
      { version: 2, madeBy: "ai", model: "gpt-5.5" },
      { version: 3 },
    ]);
  });

  it("refuses an AI without a model and a made-up author kind", async () => {
    for (const madeBy of [{ type: "ai" }, { type: "robot" }, { type: "person", model: "x" }]) {
      const refused = await drive.call("ada", "POST", "/items", {
        title: "Odd deck",
        parentId: null,
        manifest: deckManifest("Draft"),
        madeBy,
      });
      expect(refused.status).toBe(400);
    }
  });

  it("keeps a restore as the person's own version", async () => {
    const deck = (
      await drive.call("ada", "POST", "/items", {
        title: "Restore deck",
        parentId: null,
        manifest: deckManifest("Draft"),
        madeBy: { type: "ai", model: "claude-sonnet-5-5" },
      })
    ).json as DriveItem;
    await drive.call("ada", "POST", `/items/${deck.id}/versions`, { baseVersion: 1, manifest: deckManifest("Final") });
    await drive.call("ada", "POST", `/items/${deck.id}/versions/1/restore`, { baseVersion: 2 });
    const third = (await drive.call("ada", "GET", `/items/${deck.id}/versions/3`)).json as DriveVersion;
    expect(third.madeBy).toEqual({ type: "person" });
    expect(third.manifest).toEqual(deckManifest("Draft"));
  });
});
