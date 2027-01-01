import { describe, expect, it } from "vitest";
import { composeActionFrom, keepingCompose, withoutCompose } from "./compose-link.ts";

describe("a link that opens the message box", () => {
  it("dictates and takes shared content only inside the phone app", async () => {
    const inside = async () => true;
    const outside = async () => false;
    expect(await composeActionFrom("dictate", inside)).toBe("dictate");
    expect(await composeActionFrom("dictate", outside)).toBe("type");
    expect(await composeActionFrom("share", inside)).toBe("share");
    expect(await composeActionFrom("share", outside)).toBe("type");
    expect(await composeActionFrom("type", inside)).toBe("type");
    expect(await composeActionFrom("send", inside)).toBeNull();
  });

  it("only focuses when the gateway does not answer, as on a desktop without one", async () => {
    expect(await composeActionFrom("dictate", () => Promise.reject(new Error("not_found")))).toBe("type");
  });

  it("goes along when a chat opens at another address", () => {
    expect(keepingCompose("/agents", new URLSearchParams("compose=share&theme=dark"))).toBe("/agents?compose=share");
    expect(keepingCompose("/agents", new URLSearchParams("theme=dark"))).toBe("/agents");
  });

  it("leaves the address without the parameter and keeps the rest", () => {
    const before = new URLSearchParams("compose=dictate&theme=dark");
    expect(withoutCompose(before).toString()).toBe("theme=dark");
    expect(before.get("compose")).toBe("dictate");
  });
});
