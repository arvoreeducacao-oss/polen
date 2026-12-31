import { describe, expect, it } from "vitest";
import { SyncOrigin, parseSyncRecord } from "./sync.ts";

const project = {
  name: "Q4 planning",
  description: "",
  instructions: "",
  memoryScope: "project",
  createdAt: "2026-11-26T12:00:00.000Z",
  updatedAt: "2026-11-26T12:00:00.000Z",
  deletedAt: null,
};

describe("sync contract", () => {
  it("parses a live record with the schema of its entity", () => {
    expect(parseSyncRecord({ entity: "project", id: "prj_q4", deleted: false, data: project })).toEqual({
      entity: "project",
      id: "prj_q4",
      deleted: false,
      data: project,
    });
  });

  it("parses a deletion without data", () => {
    expect(parseSyncRecord({ entity: "message", id: "msg_1", deleted: true })).toEqual({
      entity: "message",
      id: "msg_1",
      deleted: true,
    });
  });

  it("refuses unknown entities, unknown fields, data of another entity and odd ids", () => {
    expect(parseSyncRecord({ entity: "connection", id: "con_1", deleted: true })).toBeNull();
    expect(
      parseSyncRecord({ entity: "project", id: "prj_q4", deleted: false, data: { ...project, apiKey: "x" } }),
    ).toBeNull();
    expect(parseSyncRecord({ entity: "conversation", id: "chat_1", deleted: false, data: project })).toBeNull();
    expect(parseSyncRecord({ entity: "project", id: "../etc/passwd", deleted: true })).toBeNull();
    expect(parseSyncRecord({ entity: "project", id: "prj_q4", deleted: true, extra: 1 })).toBeNull();
  });

  it("accepts the cloud and desktop ids as origins only", () => {
    expect(SyncOrigin.safeParse("cloud").success).toBe(true);
    expect(SyncOrigin.safeParse("dev_northwindmac0001").success).toBe(true);
    expect(SyncOrigin.safeParse("phone").success).toBe(false);
  });
});
