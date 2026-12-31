import { describe, expect, it } from "vitest";
import { timeBreaks } from "./time-breaks.ts";

const said = (id: string, at: string, kind = "assistant") => ({ id, kind, at });

describe("timeBreaks", () => {
  it("marks the first message and the one after a quiet hour", () => {
    const breaks = timeBreaks([
      said("a", "2026-03-02T11:00:00"),
      said("b", "2026-03-02T11:20:00", "user"),
      said("c", "2026-03-02T12:20:00"),
    ]);
    expect([...breaks]).toEqual(["a", "c"]);
  });

  it("marks the first message of another day", () => {
    const breaks = timeBreaks([said("a", "2026-03-02T23:50:00"), said("b", "2026-03-03T00:05:00")]);
    expect([...breaks]).toEqual(["a", "b"]);
  });

  it("leaves the line of a started run to say its own time", () => {
    const breaks = timeBreaks([said("run", "2026-03-02T11:00:00", "started"), said("a", "2026-03-02T11:01:00")]);
    expect([...breaks]).toEqual([]);
  });

  it("does not count what the agent did alone as talk", () => {
    const breaks = timeBreaks([
      said("a", "2026-03-02T09:00:00"),
      said("did", "2026-03-02T09:50:00", "did"),
      said("b", "2026-03-02T10:10:00"),
    ]);
    expect([...breaks]).toEqual(["a", "b"]);
  });
});
