import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { picturesOf } from "./picture-room.tsx";
import { PictureStage } from "./picture-stage.tsx";

const item = (id: string, title: string, updatedAt: string, kind: DriveItem["kind"] = "file"): DriveItem => ({
  id,
  kind,
  title,
  parentId: "folder_fair",
  ownerId: "person_dana",
  teamFolder: false,
  currentVersion: 1,
  access: { owner: true, role: null },
  starred: false,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt,
  trashedAt: null,
});

describe("the images of a folder", () => {
  it("follow the order of the folder and leave out what is not an image", () => {
    const folder = [
      item("item_booth", "Booth.jpg", "2026-03-01T10:00:00.000Z"),
      item("item_quote", "Quote.pdf", "2026-03-04T10:00:00.000Z"),
      item("item_photos", "Photos.png", "2026-03-05T10:00:00.000Z", "folder"),
      item("item_stage", "Stage.png", "2026-03-03T10:00:00.000Z"),
    ];
    expect(picturesOf(folder).map(({ id }) => id)).toEqual(["item_stage", "item_booth"]);
  });

  it("are read by name", () => {
    const html = renderToStaticMarkup(<PictureStage src="/api/files/one" name="Booth.jpg" onEnd={() => undefined} />);
    expect(html).toContain('alt="Booth.jpg"');
    expect(html).toContain('src="/api/files/one"');
  });
});
