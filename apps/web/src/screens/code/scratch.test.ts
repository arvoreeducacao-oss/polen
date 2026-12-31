import { expect, it } from "vitest";
import { codeApi } from "./api.ts";
import { opensAsSpreadsheet, playsInChat } from "./scratch.tsx";

it("plays videos and animated pictures in the chat and leaves other files as files", () => {
  expect(playsInChat("Quarterly results.mp4")).toBe("video");
  expect(playsInChat("clip.WEBM")).toBe("video");
  expect(playsInChat("loop.gif")).toBe("picture");
  expect(playsInChat("totals.xlsx")).toBeNull();
  expect(opensAsSpreadsheet("totals.xlsx")).toBe(true);
});

it("asks for the file by its path", () => {
  expect(codeApi.mediaUrl("chat_1", "output/a b&c.mp4")).toBe(
    "/api/code/sessions/chat_1/media?path=output%2Fa%20b%26c.mp4",
  );
});
