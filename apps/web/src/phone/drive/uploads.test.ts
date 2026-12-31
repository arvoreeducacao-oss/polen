import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api.ts";
import { createUploads, type UploadPlace, type UploadSteps } from "./uploads.ts";

const plan = new File(["plan"], "Plan.pdf");
const photo = new File(["photo"], "Photo.png");

function set(steps: Partial<UploadSteps> = {}) {
  const calls = {
    send: vi.fn(steps.send ?? (async (file: File) => `id_${file.name}`)),
    save: vi.fn(steps.save ?? (async () => undefined)),
    onEnd: vi.fn(),
  };
  const place: UploadPlace = { parentId: "folder_fair", saves: true, onArrived: vi.fn() };
  return { ...calls, place, uploads: createUploads(calls) };
}

describe("the uploads of the phone", () => {
  it("sends one file at a time and puts each one in its folder", async () => {
    const { uploads, send, save, place, onEnd } = set();
    await uploads.add([plan, photo], place);
    expect(send.mock.calls.map(([file]) => file.name)).toEqual(["Plan.pdf", "Photo.png"]);
    expect(save.mock.calls).toEqual([
      ["id_Plan.pdf", "folder_fair"],
      ["id_Photo.png", "folder_fair"],
    ]);
    expect(place.onArrived).toHaveBeenCalledTimes(2);
    expect(onEnd.mock.calls).toEqual([[true], [true]]);
    expect(uploads.list()).toEqual([]);
  });

  it("leaves the file with the person when there is no Drive to save it in", async () => {
    const { uploads, save, place } = set();
    await uploads.add([plan], { ...place, saves: false });
    expect(save).not.toHaveBeenCalled();
  });

  it("shows how much of the file went", async () => {
    const shares: number[] = [];
    const { uploads, place } = set({
      send: async (_file, onShare) => {
        onShare(0.5);
        return "id";
      },
    });
    uploads.subscribe(() => shares.push(uploads.list()[0]?.share ?? 1));
    await uploads.add([plan], place);
    expect(shares).toContain(0.5);
  });

  it("keeps the one that failed, says why and goes on with the next", async () => {
    const { uploads, place, onEnd } = set({
      send: async (file) => {
        if (file === plan) throw new ApiError(0, "offline");
        return "id";
      },
    });
    await uploads.add([plan, photo], place);
    expect(uploads.list().map(({ name, problem }) => [name, problem])).toEqual([["Plan.pdf", "offline"]]);
    expect(onEnd.mock.calls).toEqual([[false], [true]]);
  });

  it("names a file that is too big", async () => {
    const { uploads, place } = set({ send: () => Promise.reject(new ApiError(413, "too_large")) });
    await uploads.add([plan], place);
    expect(uploads.list()[0]?.problem).toBe("too_large");
  });

  it("does not send again a file that only failed to enter the Drive", async () => {
    let refuses = true;
    const { uploads, send, save, place } = set({
      save: async () => {
        if (refuses) throw new ApiError(500, "unknown");
      },
    });
    await uploads.add([plan], place);
    const [stuck] = uploads.list();
    expect(stuck?.problem).toBe("not_saved");
    refuses = false;
    await uploads.retry(stuck?.id ?? 0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(2);
    expect(uploads.list()).toEqual([]);
  });

  it("stops the one the person takes off the list, without a warning", async () => {
    const { uploads, place, onEnd } = set({
      send: (_file, _onShare, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new ApiError(0, "stopped")));
        }),
    });
    const sending = uploads.add([plan], place);
    uploads.drop(uploads.list()[0]?.id ?? 0);
    await sending;
    expect(uploads.list()).toEqual([]);
    expect(onEnd).not.toHaveBeenCalled();
  });
});
