import { describe, expect, it } from "vitest";
import { oldAddressTarget } from "./old-address.tsx";

describe("an old canvas link", () => {
  it("lands on the proposal item, keeping the screen and version", () => {
    expect(
      oldAddressTarget({ itemId: "prop_01", fileId: "file_01", proposal: "checkout" }, "checkout", "#cart/v3"),
    ).toBe("/drive/i/prop_01#cart/v3");
  });

  it("lands on the file when the proposal is gone, and lets the viewer say so", () => {
    expect(oldAddressTarget({ itemId: "file_01", fileId: "file_01", proposal: null }, "gone", "")).toBe(
      "/drive/i/file_01?proposal=gone",
    );
  });

  it("drops a fragment that is not a screen link", () => {
    expect(oldAddressTarget({ itemId: "file_01", fileId: "file_01", proposal: null }, null, "#x/../../api")).toBe(
      "/drive/i/file_01",
    );
  });
});
