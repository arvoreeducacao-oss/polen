import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { currentPhoneFrame, framesAround, phoneChips, phoneFrameHeight, phoneFrameOrder } from "./phone-list.ts";

const design = Design.parse({
  schemaVersion: 1,
  css: "",
  start: null,
  sections: [
    { id: "s_signin", name: "Sign in" },
    { id: "s_empty", name: "Empty" },
    { id: "s_meals", name: "Meals" },
  ],
  frames: [
    {
      id: "f_menu",
      name: "Menu",
      device: "phone",
      x: 0,
      y: 900,
      width: 375,
      height: 812,
      html: "",
      section: "s_meals",
    },
    {
      id: "f_login",
      name: "Log in",
      device: "phone",
      x: 0,
      y: 0,
      width: 375,
      height: 812,
      html: "",
      section: "s_signin",
    },
    { id: "f_loose", name: "Loose", device: "desktop", x: 900, y: 0, width: 1440, height: 900, html: "" },
    {
      id: "f_cart",
      name: "Cart",
      device: "phone",
      x: 455,
      y: 900,
      width: 375,
      height: 812,
      html: "",
      section: "s_meals",
    },
  ],
});

describe("phone list", () => {
  it("lists frames group by group, loose frames first, and one chip per section with frames", () => {
    expect(phoneFrameOrder(design).map((frame) => frame.id)).toEqual(["f_loose", "f_login", "f_menu", "f_cart"]);
    expect(phoneChips(design)).toEqual([
      { id: "s_signin", name: "Sign in", count: 1, firstFrame: "f_login" },
      { id: "s_meals", name: "Meals", count: 2, firstFrame: "f_menu" },
    ]);
  });

  it("scales a frame to the screen width and keeps its proportion", () => {
    expect(phoneFrameHeight({ width: 1440, height: 900 }, 343)).toBe(214);
    expect(phoneFrameHeight({ width: 375, height: 812 }, 343)).toBe(743);
    expect(phoneFrameHeight({ width: 375, height: 812 }, 0)).toBe(0);
  });

  it("takes the last frame whose top has scrolled past as the current one", () => {
    const tops = [
      { id: "f_a", top: 0 },
      { id: "f_b", top: 400 },
      { id: "f_c", top: 900 },
    ];
    expect(currentPhoneFrame(tops, 0)).toBe("f_a");
    expect(currentPhoneFrame(tops, 398)).toBe("f_a");
    expect(currentPhoneFrame(tops, 399.5)).toBe("f_b");
    expect(currentPhoneFrame(tops, 400)).toBe("f_b");
    expect(currentPhoneFrame(tops, 5000)).toBe("f_c");
    expect(currentPhoneFrame([], 10)).toBeNull();
  });

  it("without an intersection observer, mounts the frame on screen, one before it and two after it", () => {
    const frames = ["f_a", "f_b", "f_c", "f_d", "f_e"].map((id) => ({ id }));
    expect([...framesAround(frames, "f_c")]).toEqual(["f_b", "f_c", "f_d", "f_e"]);
    expect([...framesAround(frames, null)]).toEqual(["f_a", "f_b", "f_c"]);
    expect([...framesAround(frames, "f_e")]).toEqual(["f_d", "f_e"]);
  });
});
