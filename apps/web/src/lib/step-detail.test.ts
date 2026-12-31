import { describe, expect, it } from "vitest";
import { elapsedParts, elapsedSeconds } from "./elapsed.ts";
import { detailLooksLikeCode, retriedStepIds, summarizeSteps } from "./step-detail.ts";

describe("detailLooksLikeCode", () => {
  it("treats paths, commands and addresses as code", () => {
    expect(detailLooksLikeCode("CS / Onboarding / welcome-sequence.md")).toBe(true);
    expect(detailLooksLikeCode('grep -c "day 3" exports/emails.csv')).toBe(true);
    expect(detailLooksLikeCode("https://northwind.example/pricing")).toBe(true);
    expect(detailLooksLikeCode("src/billing/invoice.ts")).toBe(true);
    expect(detailLooksLikeCode("churn_by_plan")).toBe(true);
    expect(detailLooksLikeCode("SELECT plan, COUNT(*) FROM accounts GROUP BY plan")).toBe(true);
  });

  it("keeps plain words and sentences as text", () => {
    expect(detailLooksLikeCode("onboarding emails for starter")).toBe(false);
    expect(detailLooksLikeCode("Iara prefers short answers")).toBe(false);
    expect(detailLooksLikeCode("pricing")).toBe(false);
    expect(detailLooksLikeCode("Select the plans that churned most")).toBe(false);
    expect(detailLooksLikeCode("   ")).toBe(false);
  });
});

describe("summarizeSteps", () => {
  it("counts tools and the ones that failed or were denied", () => {
    expect(
      summarizeSteps([{ status: "done" }, { status: "error" }, { status: "denied" }, { status: "done" }], true),
    ).toEqual({ tools: 4, failed: 2, thought: true });
    expect(summarizeSteps([], false)).toEqual({ tools: 0, failed: 0, thought: false });
  });

  it("does not count a failure the model fixed by calling the same tool again", () => {
    const steps = [
      { id: "a", name: "mcp__moss__edit_document", status: "error" },
      { id: "b", name: "read_artifact", status: "done" },
      { id: "c", name: "edit_document", status: "done" },
      { id: "d", name: "edit_board", status: "error" },
      { id: "e", name: "web_search", status: "denied" },
    ];
    const retried = retriedStepIds(steps);
    expect([...retried]).toEqual(["a"]);
    expect(summarizeSteps(steps, false, retried)).toEqual({ tools: 5, failed: 2, thought: false });
  });

  it("treats a retry that is still running as a retry", () => {
    expect([
      ...retriedStepIds([
        { id: "a", name: "edit_document", status: "error" },
        { id: "b", name: "edit_document", status: "running" },
      ]),
    ]).toEqual(["a"]);
  });
});

describe("elapsed time", () => {
  it("counts whole seconds and never goes negative", () => {
    expect(elapsedSeconds(1_000, 13_900)).toBe(12);
    expect(elapsedSeconds(5_000, 1_000)).toBe(0);
    expect(elapsedSeconds(Number.NaN, 1_000)).toBe(0);
  });

  it("splits minutes and seconds", () => {
    expect(elapsedParts(125)).toEqual({ minutes: 2, seconds: 5 });
    expect(elapsedParts(42)).toEqual({ minutes: 0, seconds: 42 });
  });
});
