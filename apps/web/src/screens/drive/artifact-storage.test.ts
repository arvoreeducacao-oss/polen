import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api.ts";
import { computerState, resetComputerForTests, setComputerState } from "../../lib/computer.ts";
import { answerStorageCall, parseStorageCall } from "../apps/bridge.ts";
import { driveItemStorageHost } from "./artifact-storage.ts";

type Fetched = { url: string; method: string; body: unknown };

const keyInfo = { key: "ticket:1042", size: 17, updatedAt: "2026-11-30T12:00:00.000Z", updatedBy: null };

function stubDrive(answer: (url: string, method: string) => Response): Fetched[] {
  const fetched: Fetched[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      fetched.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : null });
      return answer(url, method);
    }),
  );
  return fetched;
}

afterEach(() => {
  resetComputerForTests();
  vi.unstubAllGlobals();
});

describe("driveItemStorageHost", () => {
  it("keeps the person's own data and the shared data of the Drive item it was made for", async () => {
    const fetched = stubDrive((url, method) => {
      if (url.includes("/shared-data")) {
        if (method === "PUT") return Response.json(keyInfo);
        if (method === "DELETE") return Response.json({ removed: true });
        if (!url.includes("/shared-data/")) return Response.json({ keys: [keyInfo], bytes: 17 });
        return Response.json({ entry: { ...keyInfo, value: { status: "open" } } });
      }
      return method === "GET" ? Response.json({ value: { owner: "me" } }) : new Response(null, { status: 204 });
    });
    const storage = driveItemStorageHost("item_queue_0001");
    expect(await storage.readData("filters")).toEqual({ owner: "me" });
    await storage.writeData("filters", { owner: "lin" });
    await storage.removeData("filters");
    expect(await storage.shared.read("ticket:1042")).toEqual({ status: "open" });
    await storage.shared.write("ticket:1042", { status: "done" });
    await storage.shared.remove("ticket:1042");
    expect(await storage.shared.list("")).toEqual(["ticket:1042"]);
    expect(fetched).toEqual([
      { url: "/api/drive/items/item_queue_0001/data/filters", method: "GET", body: null },
      { url: "/api/drive/items/item_queue_0001/data/filters", method: "PUT", body: { value: { owner: "lin" } } },
      { url: "/api/drive/items/item_queue_0001/data/filters", method: "DELETE", body: null },
      { url: "/api/drive/items/item_queue_0001/shared-data/ticket%3A1042", method: "GET", body: null },
      {
        url: "/api/drive/items/item_queue_0001/shared-data/ticket%3A1042",
        method: "PUT",
        body: { value: { status: "done" } },
      },
      { url: "/api/drive/items/item_queue_0001/shared-data/ticket%3A1042", method: "DELETE", body: null },
      { url: "/api/drive/items/item_queue_0001/shared-data", method: "GET", body: null },
    ]);
  });

  it("answers null for empty keys and shared_unavailable once the Drive refuses the item", async () => {
    stubDrive(() => Response.json({ error: "not_found" }, { status: 404 }));
    const storage = driveItemStorageHost("item_queue_0001");
    const own = parseStorageCall({ type: "polen:app-call", id: "c1", method: "storage.get", args: { key: "filters" } });
    expect(await answerStorageCall(storage, own!)).toMatchObject({ ok: true, value: null });
    const shared = parseStorageCall({
      type: "polen:app-call",
      id: "c2",
      method: "storage.shared.get",
      args: { key: "ticket:1042" },
    });
    expect(await answerStorageCall(storage, shared!)).toMatchObject({ ok: false, error: "shared_unavailable" });
    await expect(storage.shared.read("ticket:1042")).rejects.toBeInstanceOf(ApiError);
  });

  it("holds what a page saves until the person's computer is up", async () => {
    resetComputerForTests(async () => null);
    let up = false;
    const fetched = stubDrive(() =>
      up ? new Response(null, { status: 204 }) : Response.json({ error: "computer_starting" }, { status: 503 }),
    );
    const saved = driveItemStorageHost("item_queue_0001").writeData("filters", { owner: "lin" });
    await expect.poll(computerState).toBe("starting");
    up = true;
    setComputerState("ready");
    await saved;
    expect(fetched.map((call) => call.body)).toEqual([{ value: { owner: "lin" } }, { value: { owner: "lin" } }]);
  });

  it("rejects an answer of the wrong shape", async () => {
    stubDrive(() => Response.json({ entry: { key: "ticket:1042", value: 1 } }));
    await expect(driveItemStorageHost("item_queue_0001").shared.read("ticket:1042")).rejects.toThrow();
  });
});
