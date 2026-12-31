import { describe, expect, it } from "vitest";
import {
  DriveAccessList,
  DriveItemReaders,
  DriveManifest,
  DriveMentionable,
  DrivePrincipal,
  GrantBody,
  MoveItemsBody,
  canDo,
  driveBlobRefs,
  highestRole,
  maxDriveFileBytes,
} from "./drive.ts";

const sha = "a".repeat(64);

describe("canDo", () => {
  it("lets the owner do everything, deleting included", () => {
    for (const action of ["read", "comment", "write", "share", "move", "delete"] as const) {
      expect(canDo({ owner: true, role: null }, action, "artifact")).toBe(true);
    }
  });

  it("follows the role ladder for everyone else", () => {
    expect(canDo({ owner: false, role: "viewer" }, "read", "artifact")).toBe(true);
    expect(canDo({ owner: false, role: "viewer" }, "comment", "artifact")).toBe(false);
    expect(canDo({ owner: false, role: "commenter" }, "comment", "artifact")).toBe(true);
    expect(canDo({ owner: false, role: "commenter" }, "write", "artifact")).toBe(false);
    expect(canDo({ owner: false, role: "editor" }, "write", "artifact")).toBe(true);
    expect(canDo({ owner: false, role: "editor" }, "share", "folder")).toBe(true);
    expect(canDo({ owner: false, role: "editor" }, "move", "project")).toBe(true);
  });

  it("refuses everything without a role", () => {
    expect(canDo({ owner: false, role: null }, "read", "file")).toBe(false);
  });

  it("keeps deleting for the owner only", () => {
    expect(canDo({ owner: false, role: "editor" }, "delete", "artifact")).toBe(false);
  });

  it("lets only the owner keep a conversation going", () => {
    expect(canDo({ owner: false, role: "editor" }, "write", "conversation")).toBe(false);
    expect(canDo({ owner: false, role: "editor" }, "comment", "conversation")).toBe(true);
    expect(canDo({ owner: true, role: null }, "write", "conversation")).toBe(true);
  });
});

describe("highestRole", () => {
  it("picks the strongest role and returns null for none", () => {
    expect(highestRole(["viewer", "editor", "commenter"])).toBe("editor");
    expect(highestRole([])).toBeNull();
  });
});

describe("principals", () => {
  it("accepts only people and groups of the company, by id", () => {
    expect(DrivePrincipal.safeParse({ kind: "person", id: "person_0001" }).success).toBe(true);
    expect(DrivePrincipal.safeParse({ kind: "group", id: "group_sales01" }).success).toBe(true);
    expect(DrivePrincipal.safeParse({ kind: "email", id: "joe@outside.example" }).success).toBe(false);
    expect(DrivePrincipal.safeParse({ kind: "domain", id: "outside.example" }).success).toBe(false);
    expect(DrivePrincipal.safeParse({ kind: "person", id: "joe@outside.example" }).success).toBe(false);
  });

  it("names the whole company by one fixed id and nothing outside it", () => {
    expect(DrivePrincipal.safeParse({ kind: "company", id: "everyone" }).success).toBe(true);
    expect(DrivePrincipal.safeParse({ kind: "company", id: "northwind.example" }).success).toBe(false);
    expect(DrivePrincipal.safeParse({ kind: "company" }).success).toBe(false);
    expect(DrivePrincipal.safeParse({ kind: "anyone", id: "everyone" }).success).toBe(false);
    expect(GrantBody.parse({ principal: { kind: "company", id: "everyone" }, role: "viewer" }).role).toBe("viewer");
  });

  it("removes a grant with a null role", () => {
    expect(GrantBody.parse({ principal: { kind: "group", id: "group_sales01" }, role: null }).role).toBeNull();
  });
});

describe("manifests", () => {
  it("keeps a conversation to messages and attachments, with no tool output", () => {
    const parsed = DriveManifest.safeParse({
      kind: "conversation",
      messages: [
        {
          id: "m1",
          role: "assistant",
          text: "Starter churn went from 3.1% to 5.4% a month.",
          attachments: [],
          model: "Sonnet 5.5",
          createdAt: "2026-11-25T12:00:00.000Z",
          toolOutput: "raw rows",
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts an artifact that points to its content blob", () => {
    const parsed = DriveManifest.safeParse({
      kind: "artifact",
      artifactKind: "html",
      language: null,
      content: { sha256: sha, size: 1200, mediaType: "text/html", name: "index.html" },
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses a blob reference that is not a sha-256 digest", () => {
    const parsed = DriveManifest.safeParse({
      kind: "file",
      blob: { sha256: "../../etc/passwd", size: 1, mediaType: "text/plain", name: "notes.txt" },
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a blob bigger than the Drive keeps", () => {
    const parsed = DriveManifest.safeParse({
      kind: "file",
      blob: { sha256: sha, size: maxDriveFileBytes + 1, mediaType: "video/mp4", name: "demo.mp4" },
    });
    expect(parsed.success).toBe(false);
  });

  it("lists every blob a manifest points to", () => {
    const blob = (digest: string) => ({ sha256: digest, size: 10, mediaType: "text/plain", name: "a.txt" });
    const message = (attachments: ReturnType<typeof blob>[]) => ({
      id: "m1",
      role: "user" as const,
      text: "",
      attachments,
      model: null,
      createdAt: "2026-11-25T12:00:00.000Z",
    });
    expect(
      driveBlobRefs({ kind: "conversation", messages: [message([blob(sha)]), message([blob("b".repeat(64))])] }).map(
        (ref) => ref.sha256,
      ),
    ).toEqual([sha, "b".repeat(64)]);
    expect(driveBlobRefs({ kind: "artifact", artifactKind: "html", language: null, content: blob(sha) })).toHaveLength(
      1,
    );
    expect(
      driveBlobRefs({ kind: "project", description: "", instructions: "", files: [], conversationIds: [] }),
    ).toEqual([]);
    expect(driveBlobRefs({ kind: "file", blob: blob(sha) })).toHaveLength(1);
  });

  it("keeps the images of an editable artifact with its version", () => {
    const sha = "a".repeat(64);
    const blob = (digest: string) => ({ sha256: digest, size: 10, mediaType: "image/png", name: "map.png" });
    const manifest = {
      kind: "artifact" as const,
      artifactKind: "document" as const,
      language: null,
      content: blob(sha),
      files: [{ id: "file_0123456789abcdef", blob: blob("c".repeat(64)) }],
    };
    expect(DriveManifest.safeParse(manifest).success).toBe(true);
    expect(driveBlobRefs(manifest).map((ref) => ref.sha256)).toEqual([sha, "c".repeat(64)]);
    expect(DriveManifest.safeParse({ ...manifest, files: [{ id: "file_x", blob: blob(sha), extra: 1 }] }).success).toBe(
      false,
    );
  });
});

describe("moving items", () => {
  it("caps a batch and asks for confirmation by default", () => {
    expect(MoveItemsBody.parse({ itemIds: ["item_000001"], parentId: null }).confirmAccessChange).toBe(false);
    expect(
      MoveItemsBody.safeParse({
        itemIds: Array.from({ length: 201 }, (_, n) => `item_${String(n).padStart(6, "0")}`),
        parentId: null,
      }).success,
    ).toBe(false);
  });
});

describe("people's photos", () => {
  const photo = "https://lh3.googleusercontent.com/a/ada-photo=s96-c";
  const reader = { id: "person_ada_0001", name: "Ada" };
  const owner = { id: "person_ada_0001", name: "Ada", email: "ada@northwind.example.com" };

  it("take an https photo, none, or a missing one", () => {
    for (const picture of [photo, null, undefined]) {
      expect(DriveItemReaders.safeParse({ count: 1, people: [{ ...reader, picture }] }).success).toBe(true);
      expect(DriveAccessList.safeParse({ owner: { ...owner, picture }, entries: [], canShare: true }).success).toBe(
        true,
      );
      expect(DriveMentionable.safeParse({ people: [{ ...owner, picture }] }).success).toBe(true);
    }
  });

  it("refuse any other address", () => {
    for (const picture of [
      "http://lh3.googleusercontent.com/a/ada",
      "javascript:alert(1)",
      `${photo}${"a".repeat(2000)}`,
    ]) {
      expect(DriveItemReaders.safeParse({ count: 1, people: [{ ...reader, picture }] }).success).toBe(false);
      expect(DriveMentionable.safeParse({ people: [{ ...owner, picture }] }).success).toBe(false);
    }
  });
});
