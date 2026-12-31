import { describe, expect, it } from "vitest";
import { executorOps } from "@polen/shared";
import { locales, translate } from "@polen/shared/i18n";
import { opKey } from "./this-mac-screen.tsx";

describe("the list of what ran on this computer", () => {
  it("has words in every language for everything the cloud computer can ask for", () => {
    for (const op of Object.values(executorOps)) {
      const key = opKey(op);
      expect(key, op).not.toBeNull();
      if (!key) continue;
      for (const locale of locales) expect(translate(locale, key), `${op} in ${locale}`).toBeTruthy();
    }
  });

  it("shows the name as it came when a newer cloud computer asks for something this app does not know", () => {
    expect(opKey("workspace.teleport")).toBeNull();
  });
});
