import { describe, expect, it } from "vitest";
import type { CompanySpendLimit } from "@polen/shared";
import { hasLimit, sortLimits, toggleAudience, withEveryGroup } from "./rules.ts";

const limit = (subject: CompanySpendLimit["subject"], name: string | null): CompanySpendLimit => ({
  subject,
  name,
  perPersonMicros: null,
  totalMicros: null,
  monthSpendMicros: 0,
});

describe("sortLimits", () => {
  it("puts the default first, then groups, then people, each by name", () => {
    const sorted = sortLimits([
      limit({ kind: "person", id: "per-helena" }, "Helena Prado"),
      limit({ kind: "group", id: "grp-sales00" }, "Sales"),
      limit({ kind: "default" }, null),
      limit({ kind: "group", id: "grp-engineering" }, "Engineering"),
    ]);
    expect(sorted.map((item) => item.name)).toEqual([null, "Engineering", "Sales", "Helena Prado"]);
  });
});

describe("withEveryGroup", () => {
  it("adds a row without a limit for each group the service has no limit for", () => {
    const engineering = { ...limit({ kind: "group", id: "grp-engineering" }, "Engineering"), perPersonMicros: 300 };
    const rows = withEveryGroup(
      [limit({ kind: "default" }, null), engineering],
      [
        { id: "grp-engineering", name: "Engineering", members: 4, monthSpendMicros: 90 },
        { id: "grp-sales00", name: "Sales", members: 2, monthSpendMicros: 40 },
      ],
    );
    expect(rows).toEqual([
      limit({ kind: "default" }, null),
      engineering,
      { ...limit({ kind: "group", id: "grp-sales00" }, "Sales"), monthSpendMicros: 40 },
    ]);
  });

  it("tells a set limit from an empty row", () => {
    expect(hasLimit(limit({ kind: "group", id: "grp-sales00" }, "Sales"))).toBe(false);
    expect(hasLimit({ ...limit({ kind: "group", id: "grp-sales00" }, "Sales"), totalMicros: 1 })).toBe(true);
  });
});

describe("toggleAudience", () => {
  it("switches everyone on and off", () => {
    expect(toggleAudience({ everyone: true }, null)).toEqual({ everyone: false, groupIds: [] });
    expect(toggleAudience({ everyone: false, groupIds: ["grp-sales00"] }, null)).toEqual({ everyone: true });
  });

  it("adds and removes one group", () => {
    expect(toggleAudience({ everyone: false, groupIds: [] }, "grp-sales00")).toEqual({
      everyone: false,
      groupIds: ["grp-sales00"],
    });
    expect(toggleAudience({ everyone: false, groupIds: ["grp-sales00", "grp-product"] }, "grp-sales00")).toEqual({
      everyone: false,
      groupIds: ["grp-product"],
    });
  });

  it("leaves everyone alone when a group is toggled", () => {
    expect(toggleAudience({ everyone: true }, "grp-sales00")).toEqual({ everyone: true });
  });
});
