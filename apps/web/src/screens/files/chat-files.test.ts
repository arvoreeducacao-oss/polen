import { describe, expect, it } from "vitest";
import { chatFilesState } from "./chat-files.ts";

const here = { known: true, loading: false, error: null };
const coming = { known: false, loading: true, error: null };
const broken = { known: false, loading: false, error: new Error("no answer") };

describe("files from the chats beside the Drive", () => {
  it("does not hold the Drive while the computer wakes up", () => {
    expect(chatFilesState({ driveReady: true, computerAway: true, library: coming, links: coming })).toEqual({
      known: false,
      loading: false,
      waiting: true,
      error: null,
    });
  });

  it("waits for both with the computer up, so the list appears once", () => {
    expect(chatFilesState({ driveReady: true, computerAway: false, library: coming, links: here })).toMatchObject({
      loading: true,
      waiting: false,
    });
  });

  it("keeps the files of the chats out until it knows which ones are already in the Drive", () => {
    expect(chatFilesState({ driveReady: true, computerAway: true, library: here, links: coming }).known).toBe(false);
    expect(chatFilesState({ driveReady: true, computerAway: false, library: here, links: here })).toEqual({
      known: true,
      loading: false,
      waiting: false,
      error: null,
    });
  });

  it("tells when they could not come, and forgives a refresh that failed", () => {
    expect(chatFilesState({ driveReady: true, computerAway: true, library: broken, links: here }).error).toBe(
      broken.error,
    );
    expect(
      chatFilesState({
        driveReady: true,
        computerAway: true,
        library: { ...here, error: broken.error },
        links: here,
      }).error,
    ).toBeNull();
  });

  it("has only these files when there is no Drive", () => {
    expect(chatFilesState({ driveReady: false, computerAway: true, library: coming, links: coming })).toEqual({
      known: true,
      loading: true,
      waiting: false,
      error: null,
    });
  });
});
