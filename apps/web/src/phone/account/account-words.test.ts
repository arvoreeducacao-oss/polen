import type { DriveShortcut } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { appNames, nameAndMore } from "./account-words.ts";

const shortcut = (itemId: string, title: string, artifactKind: DriveShortcut["artifactKind"]): DriveShortcut => ({
  itemId,
  title,
  kind: "artifact",
  artifactKind,
  parentId: null,
  parentTitle: null,
  owner: true,
  company: false,
  made: false,
});

describe("what each part of the account says", () => {
  it("names the first one and counts the others", () => {
    expect(nameAndMore([])).toBeNull();
    expect(nameAndMore(["Spring fair"])).toEqual({ name: "Spring fair", more: 0 });
    expect(nameAndMore(["Spring fair", "Budget", "Hiring"])).toEqual({ name: "Spring fair", more: 2 });
  });

  it("names each app once, the pinned ones first, and leaves the other files out", () => {
    const refunds = shortcut("i1", "Refunds", "react");
    const stock = shortcut("i2", "Stock", "html");
    const notes = shortcut("i3", "Notes", "markdown");
    expect(appNames([[stock], [notes, refunds, stock], [refunds]])).toEqual(["Stock", "Refunds"]);
  });
});
