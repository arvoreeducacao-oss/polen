import { describe, expect, it } from "vitest";
import { audienceLabel } from "./audience.tsx";

const words = { everyone: "Everyone", nobody: "Nobody" };
const groups = [
  { id: "grp-sales", name: "Sales" },
  { id: "grp-eng", name: "Engineering" },
];

describe("audienceLabel", () => {
  it("names everyone", () => {
    expect(audienceLabel({ everyone: true }, groups, words)).toBe("Everyone");
  });

  it("names the picked groups", () => {
    expect(audienceLabel({ everyone: false, groupIds: ["grp-eng", "grp-sales"] }, groups, words)).toBe(
      "Engineering, Sales",
    );
  });

  it("says nobody when no group is picked", () => {
    expect(audienceLabel({ everyone: false, groupIds: [] }, groups, words)).toBe("Nobody");
  });
});
