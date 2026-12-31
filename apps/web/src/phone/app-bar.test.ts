import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appBarEvent, coverAppBar, raiseAppBar, type AppBar } from "./app-bar.ts";
import { holdLayer } from "./back-guard.tsx";

const item = (id: string) => ({ id, label: id, icon: "<svg></svg>" });
const barOn = (active: string): AppBar => ({
  items: [item("chats"), item("drive")],
  active,
  action: item("search"),
});

const calls: string[] = [];
const releases: (() => void)[] = [];
const settled = () => Promise.resolve();

function raise(bar: AppBar, choose: (id: string) => void = () => undefined) {
  const release = raiseAppBar({ bar, choose });
  releases.push(release);
  return release;
}

function touch(id: string) {
  window.dispatchEvent(new CustomEvent(appBarEvent, { detail: id }));
}

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      toolsAppBar: {
        version: 2,
        show: (bar: AppBar) => calls.push(bar.active),
        hide: () => calls.push("hidden"),
      },
    }),
  );
});

afterEach(async () => {
  for (const release of releases.splice(0)) release();
  await settled();
  vi.unstubAllGlobals();
});

describe("the bar the app draws", () => {
  it("stays where it is while one screen takes the place of another", async () => {
    const leave = raise(barOn("chats"));
    await settled();
    leave();
    raise(barOn("chats"));
    await settled();
    expect(calls).toEqual(["chats"]);
  });

  it("follows the place that is open", async () => {
    raise(barOn("chats"))();
    raise(barOn("agent"))();
    raise(barOn("drive"));
    await settled();
    expect(calls).toEqual(["drive"]);
  });

  it("leaves with the screen that asked for it", async () => {
    const leave = raise(barOn("chats"));
    await settled();
    leave();
    await settled();
    expect(calls).toEqual(["chats", "hidden"]);
  });

  it("goes away while a sheet or a menu is open", async () => {
    raise(barOn("chats"));
    await settled();
    const closeSheet = holdLayer(() => undefined);
    await settled();
    const closeMenu = holdLayer(() => undefined);
    closeMenu();
    await settled();
    closeSheet();
    await settled();
    expect(calls).toEqual(["chats", "hidden", "chats"]);
  });

  it("goes away while the menu is out, even when a sheet opens and closes over it", async () => {
    raise(barOn("chats"));
    await settled();
    const uncover = coverAppBar();
    await settled();
    holdLayer(() => undefined)();
    await settled();
    expect(calls).toEqual(["chats", "hidden"]);
    uncover();
    await settled();
    expect(calls).toEqual(["chats", "hidden", "chats"]);
  });

  it("tells the screen what was touched, and does not repeat what the app already drew", async () => {
    const chosen: string[] = [];
    const leave = raise(barOn("chats"), (id) => chosen.push(id));
    await settled();
    touch("drive");
    leave();
    raise(barOn("drive"), (id) => chosen.push(id));
    await settled();
    touch("drive");
    expect(chosen).toEqual(["drive", "drive"]);
    expect(calls).toEqual(["chats"]);
  });

  it("tells the screen about the round button, and asks for the bar again once the person is back", async () => {
    const chosen: string[] = [];
    const leave = raise(barOn("chats"), (id) => chosen.push(id));
    await settled();
    touch("search");
    leave();
    await settled();
    raise(barOn("chats"));
    await settled();
    expect(chosen).toEqual(["search"]);
    expect(calls).toEqual(["chats", "hidden", "chats"]);
  });

  it("does not answer a touch that arrives after a sheet covered it", async () => {
    const chosen: string[] = [];
    raise(barOn("chats"), (id) => chosen.push(id));
    await settled();
    const closeSheet = holdLayer(() => undefined);
    await settled();
    touch("drive");
    closeSheet();
    expect(chosen).toEqual([]);
  });

  it.each([
    { from: "a browser that has no such bar", app: {} },
    { from: "an app whose bar is not the one of the system", app: { toolsAppBar: { version: 1 } } },
  ])("asks nothing of $from", async ({ app }) => {
    vi.stubGlobal("window", Object.assign(new EventTarget(), app));
    raise(barOn("chats"));
    holdLayer(() => undefined)();
    await settled();
    expect(calls).toEqual([]);
  });
});
