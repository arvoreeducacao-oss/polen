import { describe, expect, it } from "vitest";
import { menuWidth, settleMs, settlesOpen, slidePath } from "./menu-slide.ts";

describe("menuWidth", () => {
  it("leaves a strip of the page on a phone, and stops growing on a wider screen", () => {
    expect(menuWidth(390)).toBe(330);
    expect(menuWidth(320)).toBe(271);
    expect(menuWidth(760)).toBe(360);
  });
});

describe("slidePath", () => {
  it("waits until the finger has gone far enough to know", () => {
    expect(slidePath({ dx: 6, dy: 2, open: false })).toBe("still");
  });

  it("opens to the right and closes to the left", () => {
    expect(slidePath({ dx: 20, dy: 4, open: false })).toBe("slide");
    expect(slidePath({ dx: -20, dy: 4, open: true })).toBe("slide");
    expect(slidePath({ dx: -20, dy: 4, open: false })).toBe("other");
    expect(slidePath({ dx: 20, dy: 4, open: true })).toBe("other");
  });

  it("leaves a finger that goes up or down to the list under it", () => {
    expect(slidePath({ dx: 20, dy: 18, open: false })).toBe("other");
    expect(slidePath({ dx: 0, dy: -30, open: true })).toBe("other");
  });
});

describe("settlesOpen", () => {
  it("goes to the nearer side when the finger stops", () => {
    expect(settlesOpen({ at: 200, width: 330, speed: 0 })).toBe(true);
    expect(settlesOpen({ at: 120, width: 330, speed: 0.2 })).toBe(false);
  });

  it("goes where the finger throws it, near or far", () => {
    expect(settlesOpen({ at: 40, width: 330, speed: 0.9 })).toBe(true);
    expect(settlesOpen({ at: 300, width: 330, speed: -0.9 })).toBe(false);
  });
});

describe("settleMs", () => {
  it("takes less time for a shorter way and for a faster finger", () => {
    const whole = settleMs({ left: 330, width: 330, speed: 0 });
    expect(whole).toBe(320);
    expect(settleMs({ left: 150, width: 330, speed: 0 })).toBeLessThan(whole);
    expect(settleMs({ left: 330, width: 330, speed: 3 })).toBeLessThan(whole);
  });

  it("does not jump, and does not wait when there is no way left", () => {
    expect(settleMs({ left: 4, width: 330, speed: 6 })).toBe(140);
    expect(settleMs({ left: 0, width: 330, speed: 0 })).toBe(0);
  });
});
