import { describe, expect, it } from "vitest";
import { activeDeviceFilter, deviceCounts, flowLinks, framesOnDevice } from "./toolbar-filters.ts";

const frame = (id: string, device: "phone" | "tablet" | "desktop" | "custom", html = "") => ({ id, device, html });

describe("device filter", () => {
  const frames = [frame("a", "phone"), frame("b", "desktop"), frame("c", "phone")];

  it("counts only the devices the design uses, computer first", () => {
    expect(deviceCounts(frames)).toEqual([
      { device: "desktop", count: 1 },
      { device: "phone", count: 2 },
    ]);
  });

  it("keeps only the frames of the chosen device, and every frame with no filter", () => {
    expect(framesOnDevice(frames, "phone").map((item) => item.id)).toEqual(["a", "c"]);
    expect(framesOnDevice(frames, null)).toHaveLength(3);
  });

  it("drops a filter the design no longer has, or one with a single device", () => {
    expect(activeDeviceFilter("tablet", deviceCounts(frames))).toBeNull();
    expect(activeDeviceFilter("phone", deviceCounts(frames))).toBe("phone");
    expect(activeDeviceFilter("phone", deviceCounts([frame("a", "phone")]))).toBeNull();
  });
});

describe("flow", () => {
  it("links each frame to the frames its pieces lead to, once per target", () => {
    const frames = [
      frame("f_signin", "phone", '<button data-link="f_home">Go</button><a data-link="f_home">Also</a>'),
      frame("f_home", "phone", '<a data-link="f_home">Self</a><a data-link="f_gone">Missing</a>'),
    ];
    expect(flowLinks(frames)).toEqual([{ from: "f_signin", to: "f_home" }]);
  });
});
