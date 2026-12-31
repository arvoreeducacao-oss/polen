import { describe, expect, it } from "vitest";
import { draftReceived, draftTyped, startDraft, type FieldDraft } from "./field-draft.ts";

function typedAll(texts: string[], from: FieldDraft = startDraft("")): FieldDraft {
  return texts.reduce(draftTyped, from);
}

describe("field draft", () => {
  it("shows a typed text before its value comes back", () => {
    expect(typedAll(["revis", "revis\u02dc"]).text).toBe("revis\u02dc");
  });

  it("keeps an open accent when an older value arrives late", () => {
    const typing = typedAll(["revis", "revis\u02dc"]);
    const late = draftReceived(typing, "revis");
    expect(late.text).toBe("revis\u02dc");
    expect(draftReceived(late, "revis\u02dc").text).toBe("revis\u02dc");
  });

  it("keeps the last text when the values in between never arrive", () => {
    const done = draftReceived(typedAll(["r", "re", "rev"]), "rev");
    expect(done).toEqual({ text: "rev", received: "rev", sent: [] });
  });

  it("takes a value that did not come from typing", () => {
    const searched = draftReceived(typedAll(["plan"]), "plan");
    expect(draftReceived(searched, "").text).toBe("");
    expect(draftReceived(searched, "budget").text).toBe("budget");
  });

  it("does not change when the same value arrives again", () => {
    const typing = typedAll(["r"]);
    expect(draftReceived(typing, "")).toBe(typing);
  });
});
