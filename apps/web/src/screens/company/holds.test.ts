import { describe, expect, it } from "vitest";
import { folderPath, holdTargetName } from "./holds.ts";

describe("legal holds", () => {
  it("names a hold's target by the person or the folder", () => {
    expect(
      holdTargetName({
        kind: "person",
        person: { id: "per-1", name: "Rita Faria", email: "rita@northwind.example.com" },
      }),
    ).toBe("Rita Faria");
    expect(
      holdTargetName({ kind: "person", person: { id: "per-2", name: null, email: "ana@northwind.example.com" } }),
    ).toBe("ana@northwind.example.com");
    expect(holdTargetName({ kind: "folder", folder: { id: "fld-1", title: "Contracts" } })).toBe("Contracts");
  });

  it("shows where a folder lives", () => {
    expect(folderPath({ title: "Contracts", path: ["Finance"] })).toBe("Finance / Contracts");
    expect(folderPath({ title: "Board", path: [] })).toBe("Board");
  });
});
