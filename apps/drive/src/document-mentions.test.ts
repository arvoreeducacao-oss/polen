import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Sql } from "@polen/service";
import type { DriveItem, DriveManifest, ServiceNotification } from "@polen/shared";
import { notifyDocumentMentions } from "./document-mentions.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
const events: ServiceNotification[] = [];
const email = (who: string) => `${who}@northwind.example.com`;

async function stored(who: string, text: string, artifactKind: "document" | "markdown"): Promise<DriveManifest> {
  const bytes = new TextEncoder().encode(text);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await drive.upload(who, sha256, bytes);
  const name = artifactKind === "document" ? "plan.moss-doc.json" : "plan.md";
  return {
    kind: "artifact",
    artifactKind,
    language: null,
    content: { sha256, size: bytes.byteLength, mediaType: "application/json", name },
  };
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"], { notifier: { send: (event) => events.push(event) } });
  for (const who of ["ada", "grace", "lin"]) await drive.personId(who);
});

beforeEach(() => {
  events.splice(0);
});

afterAll(async () => {
  await drive.close();
});

describe("mentions in a document", () => {
  it("tell only the people newly mentioned who can open the document, never the author", async () => {
    const created = await drive.call("ada", "POST", "/items", {
      title: "Retest plan",
      parentId: null,
      manifest: await stored("ada", '{"v":1}', "document"),
      mentions: [await drive.personId("grace")],
    });
    expect(created.status).toBe(201);
    expect(events).toEqual([]);
    const item = created.json as DriveItem;
    await drive.call("ada", "PUT", `/items/${item.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "viewer",
    });
    events.splice(0);

    const written = await drive.call("ada", "POST", `/items/${item.id}/versions`, {
      baseVersion: 1,
      manifest: await stored("ada", '{"v":2}', "document"),
      mentions: [await drive.personId("grace"), await drive.personId("lin"), await drive.personId("ada")],
    });
    expect(written.status).toBe(201);
    expect(events).toEqual([
      {
        kind: "drive_mention",
        actor: { email: email("ada"), name: null },
        item: { id: item.id, title: "Retest plan", kind: "artifact" },
        version: 2,
        recipients: [email("grace")],
      },
    ]);
  });

  it("send nothing for an item that is not a document, and refuse too many mentions", async () => {
    const created = (
      await drive.call("ada", "POST", "/items", {
        title: "Notes",
        parentId: null,
        manifest: await stored("ada", "# Notes", "markdown"),
      })
    ).json as DriveItem;
    await drive.call("ada", "PUT", `/items/${created.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "viewer",
    });
    events.splice(0);
    await drive.call("ada", "POST", `/items/${created.id}/versions`, {
      baseVersion: 1,
      manifest: await stored("ada", "# Notes 2", "markdown"),
      mentions: [await drive.personId("grace")],
    });
    expect(events).toEqual([]);
    const many = await drive.call("ada", "POST", `/items/${created.id}/versions`, {
      baseVersion: 2,
      manifest: await stored("ada", "# Notes 3", "markdown"),
      mentions: Array.from({ length: 21 }, (_, index) => `person_${String(index).padStart(4, "0")}`),
    });
    expect(many.status).toBe(400);
  });

  it("keep the saved version when working out who to tell fails", async () => {
    const lines: string[] = [];
    const broken = {
      query: async () => {
        throw new Error("connection lost");
      },
    } as unknown as Sql;
    await expect(
      notifyDocumentMentions(
        broken,
        { send: (event) => events.push(event) },
        { personId: "person_ada", email: email("ada"), name: "Ada", deviceId: "device_ada" },
        {
          itemId: "item_plan",
          version: 2,
          manifest: await stored("ada", "{}", "document"),
          mentions: ["person_grace"],
        },
        (line) => lines.push(line),
      ),
    ).resolves.toBeUndefined();
    expect(events).toEqual([]);
    expect(lines).toHaveLength(1);
  });
});
