import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScreenGuide, ScreensFile } from "@polen/shared";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "lin" | "rita";

let drive: TestDrive;
let file: ScreensFile;
let proposal: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const guidePath = () => `/screens-files/${file.item.id}/guide`;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "lin", "rita"]);
  for (const who of ["ada", "lin", "rita"] as const) await drive.personId(who);
  file = (await call("ada", "POST", "/screens-files", { title: "Storefront", parentId: null })).json as ScreensFile;
  await call("ada", "PUT", `/items/${file.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "commenter",
  });
  await call("ada", "POST", `/screens-files/${file.item.id}/screens`, {
    name: "Cart",
    section: "Checkout",
    html: '<main data-el="items">Items</main>',
    madeBy: { type: "ai", model: "claude" },
  });
  proposal = (await call("ada", "POST", `/screens-files/${file.item.id}/proposals`, { title: "Pay in one step" }))
    .json as ScreensFile;
});

afterAll(async () => {
  await drive.close();
});

describe("the product guide of a Screens file", () => {
  it("starts empty, with what happened on the canvas as lessons", async () => {
    await call("lin", "POST", `/items/${file.item.id}/comments`, {
      body: "The total is too small",
      screen: { screen: "cart", version: 1, els: ["items"] },
    });
    const guide = (await call("lin", "GET", guidePath())).json as ScreenGuide;
    expect(guide).toMatchObject({ text: "", version: 0, updatedBy: null, updatedAt: null, changes: [] });
    expect(guide.lessons).toEqual([
      expect.objectContaining({ kind: "comment", screen: "cart", el: "items", text: "The total is too small" }),
    ]);
  });

  it("is written whole or by edits, keeps who changed it and what, and refuses what does not fit", async () => {
    const first = (
      await call("ada", "PUT", guidePath(), {
        text: "## Visual\n- cards use radius 12\n",
        change: "learned from the cart review",
        madeBy: { type: "ai", model: "claude" },
      })
    ).json as ScreenGuide;
    expect(first).toMatchObject({ text: "## Visual\n- cards use radius 12", version: 1, lessons: [] });
    expect(first.updatedBy).toMatch(/^claude via /);
    expect(first.changes).toEqual([
      expect.objectContaining({ change: "learned from the cart review", by: first.updatedBy }),
    ]);

    const edited = (
      await call("ada", "PUT", guidePath(), {
        edits: [{ old_string: "radius 12", new_string: "radius 16" }],
      })
    ).json as ScreenGuide;
    expect(edited.text).toBe("## Visual\n- cards use radius 16");
    expect(edited.changes.map((change) => change.change)).toEqual([null, "learned from the cart review"]);

    expect(
      (await call("ada", "PUT", guidePath(), { edits: [{ old_string: "nowhere", new_string: "x" }] })).status,
    ).toBe(400);
    expect((await call("ada", "PUT", guidePath(), { text: "x".repeat(12_001) })).status).toBe(413);
    expect(
      (await call("ada", "PUT", guidePath(), { text: "a", edits: [{ old_string: "a", new_string: "b" }] })).status,
    ).toBe(400);
    expect((await call("lin", "PUT", guidePath(), { text: "mine" })).status).toBe(403);
    expect((await call("rita", "GET", guidePath())).status).toBe(404);
  });

  it("is the same guide read from a proposal, and lists approvals and archives since the last change", async () => {
    await call("ada", "POST", `/screens-files/${proposal.item.id}/screens/cart/versions`, {
      html: '<main data-el="items">Items and pay</main>',
    });
    await call("ada", "POST", `/screens-files/${proposal.item.id}/approve`, { screen: "cart", reason: "shipped" });
    const other = (await call("ada", "POST", `/screens-files/${file.item.id}/proposals`, { title: "Wallet only" }))
      .json as ScreensFile;
    await call("ada", "POST", `/screens-files/${other.item.id}/archive`, { reason: "nobody uses wallets" });

    const guide = (await call("ada", "GET", `/screens-files/${proposal.item.id}/guide`)).json as ScreenGuide;
    expect(guide.text).toBe("## Visual\n- cards use radius 16");
    expect(guide.lessons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "approved",
          proposal: proposal.proposal?.key,
          screen: "cart",
          reason: "shipped",
        }),
        expect.objectContaining({ kind: "archived", proposal: other.proposal?.key, reason: "nobody uses wallets" }),
      ]),
    );
    expect(guide.lessons.some((lesson) => lesson.kind === "comment")).toBe(false);
  });
});
