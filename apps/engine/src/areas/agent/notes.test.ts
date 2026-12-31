import { describe, expect, it } from "vitest";
import { noteTarget } from "./service.ts";

describe("a new note in a subject", () => {
  const first = { id: "note_first", at: "2026-12-14T11:31:57.211Z" };

  it("rewrites the note from 21 minutes ago that the person has not answered, as in the second note of the morning", () => {
    expect(noteTarget(first, null, "2026-12-14T11:52:06.092Z")).toBe("note_first");
    expect(noteTarget(first, "2026-12-14T11:00:00.000Z", "2026-12-14T11:52:06.092Z")).toBe("note_first");
  });

  it("is a new message once the person answered or the last note is older than 90 minutes", () => {
    expect(noteTarget(first, "2026-12-14T11:40:00.000Z", "2026-12-14T11:52:06.092Z")).toBeNull();
    expect(noteTarget(first, null, "2026-12-14T13:02:00.000Z")).toBeNull();
    expect(noteTarget(null, null, "2026-12-14T11:52:06.092Z")).toBeNull();
  });
});
