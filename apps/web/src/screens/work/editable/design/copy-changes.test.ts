import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { Design } from "@polen/shared";
import { liveRoomSnapshot, liveRoomState } from "@polen/shared/live-room";
import { settingsPieceId } from "../piece-copy-changes.ts";
import { bringDesignCopy, compareDesignCopy, roomDesignOf } from "./copy-changes.ts";

const frame = (id: string, name: string, x: number) => ({
  id,
  name,
  device: "phone" as const,
  x,
  y: 0,
  width: 390,
  height: 844,
  html: `<h1>${name}</h1>`,
});

const base: Design = {
  schemaVersion: 1,
  css: ".moss-frame{background:#fbfaf7}",
  start: "f_home",
  frames: [frame("f_home", "Home", 0), frame("f_cart", "Cart", 450)],
};

function roomOf(design: Design): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState("design", design));
  return doc;
}

function snapshot(doc: Y.Doc) {
  const room = liveRoomSnapshot(doc);
  if (!room) throw new Error("no room");
  return room;
}

describe("design copies", () => {
  it("lists a screen the copy added and the first screen it moved to, by name", () => {
    const copy: Design = { ...base, start: "f_cart", frames: [...base.frames, frame("f_checkout", "Checkout", 900)] };
    const { mine } = compareDesignCopy(base, copy, snapshot(roomOf(base)));
    expect(mine.map((change) => [change.id, change.copy?.title, change.now?.title ?? null])).toEqual([
      ["f_checkout", "Checkout", null],
      [settingsPieceId, "Cart", "Home"],
    ]);
  });

  it("brings the copy's screens and keeps a screen someone else moved", () => {
    const copy: Design = {
      ...base,
      frames: [{ ...frame("f_home", "Home", 0), html: "<h1>Welcome</h1>" }, base.frames[1]!],
    };
    const now: Design = { ...base, frames: [base.frames[0]!, { ...base.frames[1]!, x: 600 }] };
    const doc = roomOf(now);
    expect(bringDesignCopy(doc, base, copy)).toBe(true);
    const design = roomDesignOf(snapshot(doc));
    expect(design?.frames.map((item) => [item.id, item.x, item.html])).toEqual([
      ["f_home", 0, "<h1>Welcome</h1>"],
      ["f_cart", 600, "<h1>Cart</h1>"],
    ]);
    expect(design?.start).toBe("f_home");
  });

  it("takes only the settings the copy changed, so a newer style from someone else stays", () => {
    const copy: Design = { ...base, start: "f_cart" };
    const doc = roomOf({ ...base, css: ".moss-frame{background:#0e1a14}" });
    expect(bringDesignCopy(doc, base, copy)).toBe(true);
    const design = roomDesignOf(snapshot(doc));
    expect(design?.start).toBe("f_cart");
    expect(design?.css).toBe(".moss-frame{background:#0e1a14}");
  });

  it("brings the components the copy changed", () => {
    const components = [{ id: "c_button01", name: "Primary button", html: "<button>Save</button>" }];
    const doc = roomOf(base);
    expect(bringDesignCopy(doc, base, { ...base, components })).toBe(true);
    expect(roomDesignOf(snapshot(doc))?.components).toEqual(components);
  });

  it("keeps a component someone else changed while the copy changed another", () => {
    const button = { id: "c_button01", name: "Primary button", html: "<button>Save</button>" };
    const header = { id: "c_header01", name: "Header", html: "<header>Plans</header>" };
    const start: Design = { ...base, components: [button, header] };
    const doc = roomOf({ ...start, components: [button, { ...header, html: "<header>Our plans</header>" }] });
    const copy: Design = { ...start, components: [{ ...button, name: "Main button" }, header] };
    expect(bringDesignCopy(doc, start, copy)).toBe(true);
    expect(roomDesignOf(snapshot(doc))?.components).toEqual([
      { ...button, name: "Main button" },
      { ...header, html: "<header>Our plans</header>" },
    ]);
  });

  it("clears the first screen when the copy cleared it", () => {
    const doc = roomOf(base);
    expect(bringDesignCopy(doc, base, { ...base, start: null })).toBe(true);
    expect(roomDesignOf(snapshot(doc))?.start).toBeNull();
  });

  it("removes a screen the copy deleted and moves the first screen off it", () => {
    const copy: Design = { ...base, start: "f_cart", frames: [base.frames[1]!] };
    const doc = roomOf(base);
    expect(bringDesignCopy(doc, base, copy)).toBe(true);
    const design = roomDesignOf(snapshot(doc));
    expect(design?.frames.map((item) => item.id)).toEqual(["f_cart"]);
    expect(design?.start).toBe("f_cart");
  });

  it("keeps a later change someone made elsewhere in the same screen", () => {
    const html = "<h1>Home</h1><p>Your orders</p>";
    const withHomeHtml = (design: Design, next: string): Design => ({
      ...design,
      frames: design.frames.map((item) => (item.id === "f_home" ? { ...item, html: next } : item)),
    });
    const start = withHomeHtml(base, html);
    const copy = withHomeHtml(start, "<h1>Welcome home</h1><p>Your orders</p>");
    const doc = roomOf(withHomeHtml(start, "<h1>Home</h1><p>Your recent orders</p>"));
    expect(bringDesignCopy(doc, start, copy)).toBe(true);
    expect(roomDesignOf(snapshot(doc))?.frames[0]?.html).toBe("<h1>Welcome home</h1><p>Your recent orders</p>");
  });
});
