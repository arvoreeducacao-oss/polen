import { describe, expect, it } from "vitest";
import type { CompanyAccount } from "@polen/shared";
import { driveItemIdOfLink, drivePlaceOfLink, shareableDriveUrl, shareableFrameUrl } from "./share-link.ts";

const linked: CompanyAccount = {
  status: "linked",
  server: "https://polen.northwind.example.com/",
  defaultServer: null,
  linking: null,
};

describe("shareable Drive link", () => {
  it("points a linked desktop's link at the company server, not at this computer", () => {
    expect(shareableDriveUrl({ id: "itm_1", kind: "artifact" }, linked, "http://127.0.0.1:4310")).toBe(
      "https://polen.northwind.example.com/drive/i/itm_1",
    );
    expect(shareableDriveUrl({ id: "fld_1", kind: "folder" }, linked, "http://127.0.0.1:4310")).toBe(
      "https://polen.northwind.example.com/drive/f/fld_1",
    );
  });

  it("keeps the current address when there is no linked company account", () => {
    const none: CompanyAccount = { ...linked, status: "none", server: null };
    expect(shareableDriveUrl({ id: "itm_1", kind: "artifact" }, none, "https://polen.northwind.example.com")).toBe(
      "https://polen.northwind.example.com/drive/i/itm_1",
    );
    expect(shareableDriveUrl({ id: "itm_1", kind: "artifact" }, undefined, "https://polen.example.com")).toBe(
      "https://polen.example.com/drive/i/itm_1",
    );
  });
});

describe("shareable link to one screen of a design", () => {
  it("adds the screen to the design's shareable link", () => {
    expect(shareableFrameUrl({ id: "itm_1", kind: "artifact" }, "f_plans01", linked, "http://127.0.0.1:4310")).toBe(
      "https://polen.northwind.example.com/drive/i/itm_1?frame=f_plans01",
    );
  });
});

describe("Drive item behind a page link", () => {
  const here = "https://polen.northwind.example.com";

  it("reads the item id from a link to an item on this Drive", () => {
    expect(driveItemIdOfLink(`${here}/drive/i/design_0001`, undefined, here)).toBe("design_0001");
    expect(driveItemIdOfLink(`${here}/drive/i/design_0001/?tab=screens#frame`, undefined, here)).toBe("design_0001");
  });

  it("reads it from the company server on a linked desktop", () => {
    expect(driveItemIdOfLink(`${here}/drive/i/design_0001`, linked, "http://127.0.0.1:4310")).toBe("design_0001");
  });

  it("leaves links to another site, another place or a bad id as links", () => {
    expect(driveItemIdOfLink("https://elsewhere.example.com/drive/i/design_0001", linked, here)).toBeNull();
    expect(driveItemIdOfLink(`${here}/drive/f/folder_0001`, undefined, here)).toBeNull();
    expect(driveItemIdOfLink(`${here}/drive/i/design_0001/more`, undefined, here)).toBeNull();
    expect(driveItemIdOfLink(`${here}/drive/i/a`, undefined, here)).toBeNull();
    expect(driveItemIdOfLink("not a link", undefined, here)).toBeNull();
  });
});

describe("Drive place behind a link in a document", () => {
  const here = "https://polen.northwind.example.com";

  it("reads files and folders, with what the address points at inside the file", () => {
    expect(drivePlaceOfLink(`${here}/drive/i/design_0001?tab=screens#frame`, undefined, here)).toEqual({
      folder: false,
      id: "design_0001",
      path: "/drive/i/design_0001?tab=screens#frame",
    });
    expect(drivePlaceOfLink(`${here}/drive/f/folder_0001`, undefined, here)).toEqual({
      folder: true,
      id: "folder_0001",
      path: "/drive/f/folder_0001",
    });
  });

  it("knows a link to the company server on a linked desktop, and no other site", () => {
    expect(drivePlaceOfLink(`${here}/drive/i/design_0001`, linked, "http://127.0.0.1:4310")?.id).toBe("design_0001");
    expect(drivePlaceOfLink("https://elsewhere.example.com/drive/i/design_0001", linked, here)).toBeNull();
    expect(drivePlaceOfLink("javascript:alert(1)//drive/i/design_0001", linked, here)).toBeNull();
    expect(drivePlaceOfLink(`${here}/drive/i/a"]{}`, undefined, here)).toBeNull();
  });
});
