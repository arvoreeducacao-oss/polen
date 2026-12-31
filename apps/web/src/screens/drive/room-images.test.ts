import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { boardKindSpec, type DocumentBlock } from "@polen/shared";
import { liveRoomState } from "@polen/shared/live-room";
import { RoomEditorBridge } from "../work/editable/document/document-room.ts";
import { missingRefetchMs, unknownImageIds } from "./room-images.ts";

const image = (id: string, fileId: string) =>
  ({ id, type: "image", props: { url: `moss-file:${fileId}` }, children: [] }) as DocumentBlock;

const tableWithImage = (fileId: string) =>
  ({
    id: "table1",
    type: "table",
    content: {
      type: "tableContent",
      rows: [{ cells: [[{ type: "text", text: "booth.png", styles: { imageFile: fileId } }]] }],
    },
    children: [],
  }) as DocumentBlock;

describe("unknownImageIds", () => {
  it("lists each image of the live document the Drive does not hold yet, once", () => {
    const blocks = [
      image("image1", "file_0123456789abcdef"),
      image("image2", "file_0123456789abcdef"),
      image("image3", "file_aaaaaaaaaaaaaaaa"),
      tableWithImage("file_bbbbbbbbbbbbbbbb"),
    ];
    const bridge = new RoomEditorBridge();
    bridge.attach({ read: () => blocks, apply: () => undefined });
    const room = { bridge, doc: new Y.Doc() };
    expect(unknownImageIds(room, new Set(["file_aaaaaaaaaaaaaaaa"]))).toEqual([
      "file_0123456789abcdef",
      "file_bbbbbbbbbbbbbbbb",
    ]);
    expect(
      unknownImageIds(room, new Set(["file_0123456789abcdef", "file_aaaaaaaaaaaaaaaa", "file_bbbbbbbbbbbbbbbb"])),
    ).toEqual([]);
  });

  it("lists the stored pictures of a live board the Drive does not hold yet, and skips embedded ones", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(
      doc,
      liveRoomState("board", {
        ...boardKindSpec.empty(),
        files: {
          photo: { id: "photo", mimeType: "image/jpeg", fileId: "file_0123456789abcdef", created: 1 },
          known: { id: "known", mimeType: "image/png", fileId: "file_aaaaaaaaaaaaaaaa", created: 1 },
          icon: { id: "icon", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zy8+", created: 1 },
        },
      }),
    );
    const room = { bridge: new RoomEditorBridge(), doc };
    expect(unknownImageIds(room, new Set(["file_aaaaaaaaaaaaaaaa"]))).toEqual(["file_0123456789abcdef"]);
  });

  it("knows no pictures of a room that is not open yet", () => {
    expect(unknownImageIds({ bridge: new RoomEditorBridge(), doc: new Y.Doc() }, new Set())).toBeNull();
  });
});

describe("missingRefetchMs", () => {
  it("asks often for a missing image during the first minute, then once a minute, and stops when none is missing", () => {
    expect(missingRefetchMs(null, 1_000)).toBe(false);
    expect(missingRefetchMs(0, 30_000)).toBe(5_000);
    expect(missingRefetchMs(0, 90_000)).toBe(60_000);
  });
});
