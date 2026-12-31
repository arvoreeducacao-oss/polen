import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScreensFile } from "@polen/shared";
import type { PartUsageRow, PartUsageSummary } from "./screen-components.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let file: ScreensFile;

const topbar = '<nav class="topbar"><a href="#">Orders</a><a href="#">Customers</a><a href="#">Reports</a></nav>';
const call = (method: string, path: string, payload?: unknown) => drive.call("ada", method, path, payload);
const usage = async () =>
  (
    (await call("GET", `/screens-files/${file.item.id}/part-usage`)).json as {
      parts: Record<string, { usage: PartUsageRow[] } & PartUsageSummary>;
    }
  ).parts;
const outdated = async () =>
  (
    (await call("GET", `/screens-files/${file.item.id}/viewer/overview`)).json as {
      outdated: Record<string, { part: string; shown: number; latest: number }[]>;
    }
  ).outdated;

beforeAll(async () => {
  drive = await openTestDrive(["ada"]);
  await drive.personId("ada");
  file = (await call("POST", "/screens-files", { title: "Back office", parentId: null })).json as ScreensFile;
  await call("PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: topbar });
  await call("POST", `/screens-files/${file.item.id}/screens`, {
    name: "Orders",
    section: "Sales",
    html: '<sb-part name="topbar"></sb-part><main data-el="orders">Orders</main>',
  });
  await call("POST", `/screens-files/${file.item.id}/screens/orders/official`, { version: 1 });
  await call("POST", `/screens-files/${file.item.id}/screens`, {
    name: "Customers",
    section: "Sales",
    html: `${topbar}<main data-el="customers">Customers</main>`,
  });
});

afterAll(async () => {
  await drive.close();
});

describe("shared parts on official screens", () => {
  it("leaves an official screen waiting when its part changes, until someone keeps or updates it", async () => {
    expect(await outdated()).toEqual({});
    await call("PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: `${topbar}<hr>`, note: "Divider" });
    expect(await outdated()).toEqual({ orders: [{ part: "topbar", shown: 1, latest: 2 }] });
    expect((await usage()).topbar).toMatchObject({ screens: 1, official: 1, outdated: 1 });

    const kept = await call("POST", `/screens-files/${file.item.id}/screens/orders/parts/keep`, {});
    expect(kept.json).toMatchObject({ screen: "orders", kept: { topbar: 2 } });
    expect(await outdated()).toEqual({});

    await call("PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: `${topbar}<hr class="soft">` });
    expect(await outdated()).toEqual({ orders: [{ part: "topbar", shown: 1, latest: 3 }] });

    const updated = await call("POST", `/screens-files/${file.item.id}/screens/orders/parts/update`, {
      reason: "Shipped in #42",
    });
    expect(updated.json).toMatchObject({ screen: "orders", changed: [{ part: "topbar", from: 1, to: 3 }] });
    expect(await outdated()).toEqual({});
    const composed = (await call("GET", `/screens-files/${file.item.id}/viewer/screens/orders/versions/1/composed`))
      .json as { html: string };
    expect(composed.html).toContain('<hr class="soft">');
  });

  it("turns pasted copies of a part into links, without changing how the screen looks", async () => {
    const dry = await call("POST", `/screens-files/${file.item.id}/parts/topbar/link`, { dryRun: true });
    expect(dry.json).toMatchObject({
      part: "topbar",
      dryRun: true,
      screens: 1,
      linked: [{ screen: "customers", version: 1, copies: 1, pinned: 1 }],
    });
    const before = (await call("GET", `/screens-files/${file.item.id}/viewer/screens/customers/versions/1/composed`))
      .json as { html: string };
    expect(before.html).not.toContain("sb-part");

    expect((await call("POST", `/screens-files/${file.item.id}/parts/topbar/link`, {})).json).toMatchObject({
      screens: 1,
    });
    const source = await drive.rawAs("ada", "GET", `/screens-files/${file.item.id}/screens/customers/versions/1/html`);
    expect(new TextDecoder().decode(source.bytes)).toBe(
      '<sb-part name="topbar"></sb-part><main data-el="customers">Customers</main>',
    );
    expect((await usage()).topbar?.usage.map((row) => [row.screen, row.follows])).toEqual([
      ["orders", false],
      ["customers", true],
    ]);
    expect(
      (await call("POST", `/screens-files/${file.item.id}/parts/topbar/link`, { dryRun: true })).json,
    ).toMatchObject({ screens: 0 });
  });
});
