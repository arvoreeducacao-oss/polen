import { afterEach, describe, expect, it, vi } from "vitest";
import { canGiveFile, giveFile, needsNewTap } from "./give-file.ts";

const file = new File(["# Fair budget"], "Fair budget.md", { type: "text/markdown" });

function phone(input: { app?: boolean; shares?: boolean; tapped?: boolean; share?: () => Promise<void> }) {
  vi.stubGlobal("window", input.app ? { ReactNativeWebView: { postMessage: () => undefined } } : {});
  const userActivation = input.tapped === undefined ? undefined : { isActive: input.tapped };
  vi.stubGlobal("navigator", input.shares ? { canShare: () => true, share: input.share, userActivation } : {});
}

afterEach(() => vi.unstubAllGlobals());

describe("canGiveFile", () => {
  it("offers the file where the phone shares it or the browser downloads it", () => {
    phone({ app: true, shares: true });
    expect(canGiveFile(file)).toBe(true);
    phone({});
    expect(canGiveFile(file)).toBe(true);
  });

  it("does not offer the file inside an app that can do neither", () => {
    phone({ app: true });
    expect(canGiveFile(file)).toBe(false);
  });
});

describe("giveFile", () => {
  it("tells a person who gave up from a share that failed", async () => {
    phone({ shares: true, share: () => Promise.reject(new DOMException("", "AbortError")) });
    expect(await giveFile(file)).toBe("dismissed");
    phone({ shares: true, share: () => Promise.reject(new DOMException("", "NotAllowedError")) });
    expect(await giveFile(file)).toBe("failed");
    phone({ shares: true, share: () => Promise.resolve() });
    expect(await giveFile(file)).toBe("given");
  });
});

describe("giving many files", () => {
  it("shares all of them at once", async () => {
    const share = vi.fn(() => Promise.resolve());
    phone({ shares: true, share });
    expect(await giveFile(file, new File([""], "Stand.png"))).toBe("given");
    expect(share).toHaveBeenCalledTimes(1);
  });
});

describe("needsNewTap", () => {
  it("asks for another tap only where the phone would refuse to share on its own", () => {
    phone({ shares: true, tapped: false });
    expect(needsNewTap(file)).toBe(true);
    phone({ shares: true, tapped: true });
    expect(needsNewTap(file)).toBe(false);
    phone({ shares: true });
    expect(needsNewTap(file)).toBe(false);
    phone({});
    expect(needsNewTap(file)).toBe(false);
  });
});
