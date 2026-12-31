import { describe, expect, it } from "vitest";
import { ApiError } from "../../lib/api.ts";
import { driveAuditQuery, driveNotConnected, isKnownDriveAction, withCurrent } from "./drive-admin.ts";

describe("Drive admin", () => {
  it("asks the audit for the page before a sequence, with only the filters given", () => {
    expect(driveAuditQuery({}, null)).toBe("limit=50");
    expect(driveAuditQuery({ action: "item.shared", personId: "per-1" }, 212)).toBe(
      "limit=50&before=212&action=item.shared&personId=per-1",
    );
  });

  it("tells a company without the Drive service from a failure", () => {
    expect(driveNotConnected(new ApiError(409, "not_connected"))).toBe(true);
    expect(driveNotConnected(new ApiError(502, "unreachable"))).toBe(false);
    expect(driveNotConnected(new Error("offline"))).toBe(false);
  });

  it("knows the actions it can describe and leaves the rest generic", () => {
    expect(isKnownDriveAction("item.shared")).toBe(true);
    expect(isKnownDriveAction("item.archived")).toBe(false);
  });

  it("keeps a saved value in the choices even when it isn't a preset", () => {
    expect(withCurrent([7, 30], 30)).toEqual([7, 30]);
    expect(withCurrent([7, 30], 12)).toEqual([7, 12, 30]);
    expect(withCurrent([7, 30], null)).toEqual([7, 30]);
  });
});
