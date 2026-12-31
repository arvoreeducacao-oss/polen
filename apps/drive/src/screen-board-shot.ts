import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { boardPictureSize, paddedBoardBox, type BoardPictureRequest } from "./board-picture.ts";
import { DriveFailure } from "./items.ts";
import { storedBoardImage, maxBoardImagesPerCallBytes } from "./screen-board-images.ts";
import { BoardOpsError, boardSummary, readBoard, type BoardFilter } from "./screen-boards.ts";
import { officialFile } from "./screen-pages.ts";
import type { ScreenShots } from "./screen-shots.ts";
import { viewerOverview } from "./screens-viewer.ts";

export type BoardShot = {
  page: string;
  frame: [number, number, number, number];
  items: number;
  picture: [number, number];
  png: Uint8Array;
};

const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

export async function boardShot(
  sql: Sql,
  store: BlobStore,
  shots: ScreenShots,
  caller: DriveCaller,
  itemId: string,
  ref: string,
  filter: BoardFilter = {},
): Promise<BoardShot> {
  const summary = await boardSummary(sql, caller, itemId, ref, filter);
  const narrowed = Boolean(filter.section || filter.near || filter.ids || filter.where);
  if (!summary.bounds) {
    throw new BoardOpsError(
      narrowed
        ? "nothing on this board matches; call screens_read_board to see what is there"
        : "this board is empty; draw on it with screens_write_board first",
    );
  }
  const near = filter.near;
  const [left, top, right, bottom] =
    near && near.length === 4
      ? [near[0] ?? 0, near[1] ?? 0, (near[0] ?? 0) + (near[2] ?? 0), (near[1] ?? 0) + (near[3] ?? 0)]
      : summary.bounds;
  const box = paddedBoardBox([left, top, right, bottom]);
  const size = boardPictureSize(box);
  const board = await readBoard(sql, caller, itemId, summary.page);
  if (!("items" in board)) throw new DriveFailure("not_found", 404);
  const fileId = await officialFile(sql, caller, itemId, "read");
  const overview = await viewerOverview(sql, caller, fileId);

  let total = 0;
  const images: Record<string, string> = {};
  const thumbs: Record<string, string> = {};
  const room = (bytes: Uint8Array) => {
    total += bytes.byteLength;
    return total <= maxBoardImagesPerCallBytes;
  };
  for (const item of Object.values(board.items)) {
    if (item.type === "image" && typeof item.src === "string" && item.src && !images[item.src]) {
      const image = await storedBoardImage(sql, store, fileId, item.src);
      if (image && room(image.bytes)) images[item.src] = toBase64(image.bytes);
    }
    if (item.type === "screen" && typeof item.screen === "string" && item.screen && !thumbs[item.screen]) {
      const meta = overview.screens.find((screen) => screen.id === item.screen);
      const version =
        typeof item.version === "number" ? item.version : (meta?.official ?? meta?.versions.at(-1)?.v ?? null);
      if (!version) continue;
      const thumb = await shots
        .asset(caller, fileId, item.screen, version, "thumb")
        .then(async (blob) => new Uint8Array(await new Response(blob.body).arrayBuffer()))
        .catch(() => null);
      if (thumb && room(thumb)) thumbs[item.screen] = toBase64(thumb);
    }
  }

  const request: BoardPictureRequest = {
    page: summary.page,
    overview: overview as unknown as Record<string, unknown>,
    board,
    images,
    thumbs,
    box,
    width: size.width,
    height: size.height,
  };
  const png = await shots.board(request);
  return {
    page: summary.page,
    frame: [Math.round(left), Math.round(top), Math.round(right - left), Math.round(bottom - top)],
    items: summary.count,
    picture: [size.width, size.height],
    png,
  };
}
