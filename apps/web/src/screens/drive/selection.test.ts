import { describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { canDropOn, itemsToDrag, moveWithConfirmation, selectRange, toggleSelection } from "./selection.ts";

function item(overrides: Partial<DriveItem>): DriveItem {
  return {
    id: "item_000001",
    kind: "folder",
    title: "Pricing",
    parentId: null,
    ownerId: "person_00001",
    teamFolder: false,
    currentVersion: 0,
    access: { owner: true, role: null },
    starred: false,
    createdAt: "2026-11-25T12:00:00.000Z",
    updatedAt: "2026-11-25T12:00:00.000Z",
    trashedAt: null,
    ...overrides,
  };
}

describe("selection", () => {
  it("toggles one item", () => {
    expect([...toggleSelection(new Set(["a"]), "b")].sort()).toEqual(["a", "b"]);
    expect([...toggleSelection(new Set(["a", "b"]), "a")]).toEqual(["b"]);
  });

  it("adds a range from the anchor, in either direction", () => {
    const order = ["a", "b", "c", "d"];
    expect([...selectRange(order, new Set(), "b", "d")]).toEqual(["b", "c", "d"]);
    expect([...selectRange(order, new Set(["a"]), "c", "b")].sort()).toEqual(["a", "b", "c"]);
    expect([...selectRange(order, new Set(), null, "c")]).toEqual(["c"]);
  });

  it("drags the whole selection when the dragged item is in it, and only that item otherwise", () => {
    expect(itemsToDrag(new Set(["a", "b"]), "a").sort()).toEqual(["a", "b"]);
    expect(itemsToDrag(new Set(["a", "b"]), "c")).toEqual(["c"]);
  });
});

describe("canDropOn", () => {
  it("accepts a folder the person can edit that is not being moved", () => {
    expect(canDropOn(item({ id: "folder_00001" }), ["item_000002"])).toBe(true);
    expect(canDropOn(item({ id: "folder_00001", access: { owner: false, role: "editor" } }), ["x"])).toBe(true);
  });

  it("refuses a file, a folder the person can only view, and a folder that is itself moving", () => {
    expect(canDropOn(item({ kind: "artifact" }), ["x"])).toBe(false);
    expect(canDropOn(item({ access: { owner: false, role: "viewer" } }), ["x"])).toBe(false);
    expect(canDropOn(item({ id: "folder_00001" }), ["folder_00001"])).toBe(false);
  });
});

describe("moveWithConfirmation", () => {
  it("moves straight away when access does not change", async () => {
    const calls: boolean[] = [];
    const outcome = await moveWithConfirmation({
      itemIds: ["a"],
      destination: { id: "f", title: "Pricing" },
      move: async (_ids, _parent, confirmed) => {
        calls.push(confirmed);
      },
      confirm: () => true,
    });
    expect(outcome).toBe("moved");
    expect(calls).toEqual([false]);
  });

  it("waits for an answer given later, as a dialog gives it", async () => {
    const calls: boolean[] = [];
    const outcome = await moveWithConfirmation({
      itemIds: ["a"],
      destination: { id: "f", title: "Board prep" },
      move: async (_ids, _parent, confirmed) => {
        calls.push(confirmed);
        if (!confirmed) throw new ApiError(409, "access_change_unconfirmed");
      },
      confirm: () => new Promise((resolve) => setTimeout(() => resolve(true), 5)),
    });
    expect(outcome).toBe("moved");
    expect(calls).toEqual([false, true]);
  });

  it("asks before a move that changes who can see the items, and moves only after a yes", async () => {
    const calls: boolean[] = [];
    const move = async (_ids: string[], _parent: string | null, confirmed: boolean) => {
      calls.push(confirmed);
      if (!confirmed) throw new ApiError(409, "access_change_unconfirmed");
    };
    const asked: string[] = [];
    expect(
      await moveWithConfirmation({
        itemIds: ["a"],
        destination: { id: "f", title: "Board prep" },
        move,
        confirm: (title) => {
          asked.push(title);
          return false;
        },
      }),
    ).toBe("cancelled");
    expect(asked).toEqual(["Board prep"]);
    expect(
      await moveWithConfirmation({
        itemIds: ["a"],
        destination: { id: "f", title: "Board prep" },
        move,
        confirm: () => true,
      }),
    ).toBe("moved");
    expect(calls).toEqual([false, false, true]);
  });

  it("reports a failure without asking", async () => {
    let asked = false;
    const outcome = await moveWithConfirmation({
      itemIds: ["a"],
      destination: { id: "f", title: "Pricing" },
      move: async () => {
        throw new ApiError(403, "forbidden");
      },
      confirm: () => {
        asked = true;
        return true;
      },
    });
    expect(outcome).toBe("failed");
    expect(asked).toBe(false);
  });

  it("says when a move is refused because the items are on hold", async () => {
    const outcome = await moveWithConfirmation({
      itemIds: ["a"],
      destination: { id: null, title: "My files" },
      move: async () => {
        throw new ApiError(409, "held");
      },
      confirm: () => true,
    });
    expect(outcome).toBe("held");
  });
});
