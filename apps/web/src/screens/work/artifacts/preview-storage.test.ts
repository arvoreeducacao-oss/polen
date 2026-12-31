import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../lib/api.ts";
import { answerStorageCall, type StorageHost } from "../../apps/bridge.ts";
import { artifactStorageHost, previewStorageCall } from "./preview-storage.ts";

const frame = { postMessage: () => undefined } as unknown as MessageEventSource;
const otherFrame = { postMessage: () => undefined } as unknown as MessageEventSource;

const get = { type: "polen:app-call", id: "call-1", method: "storage.get", args: { key: "items" } };
const set = { type: "polen:app-call", id: "call-2", method: "storage.set", args: { key: "items", value: ["Milk"] } };

function message(data: unknown, overrides: { source?: MessageEventSource | null; origin?: string } = {}) {
  return { source: frame, origin: "null", data, ...overrides };
}

function host(overrides: Partial<StorageHost> = {}): StorageHost {
  return {
    readData: vi.fn(async () => ["Milk"]),
    writeData: vi.fn(async () => undefined),
    removeData: vi.fn(async () => undefined),
    shared: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      list: vi.fn(async () => []),
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("previewStorageCall", () => {
  it("takes a storage call from the preview frame with the sandboxed origin", () => {
    expect(previewStorageCall(message(get), frame)).toEqual({ id: "call-1", call: get });
  });

  it("ignores messages from any other window", () => {
    expect(previewStorageCall(message(get, { source: otherFrame }), frame)).toBeNull();
    expect(previewStorageCall(message(get, { source: null }), frame)).toBeNull();
    expect(previewStorageCall(message(get), null)).toBeNull();
    expect(previewStorageCall(message(get), undefined)).toBeNull();
  });

  it("ignores messages whose origin is not the sandboxed one", () => {
    expect(previewStorageCall(message(get, { origin: "http://127.0.0.1:4310" }), frame)).toBeNull();
    expect(previewStorageCall(message(get, { origin: "https://northwind.example.com" }), frame)).toBeNull();
    expect(previewStorageCall(message(get, { origin: "" }), frame)).toBeNull();
  });

  it("ignores what is not a bridge call", () => {
    expect(previewStorageCall(message({ type: "polen:artifact-error", message: "x" }), frame)).toBeNull();
    expect(previewStorageCall(message("polen:app-call"), frame)).toBeNull();
    expect(previewStorageCall(message({ type: "polen:app-call", method: "storage.get" }), frame)).toBeNull();
  });

  it("refuses every app feature and bad storage arguments without running them", async () => {
    for (const data of [
      { type: "polen:app-call", id: "call-3", method: "notify", args: { title: "Hi", body: "" } },
      { type: "polen:app-call", id: "call-4", method: "menuBar.set", args: { title: "3" } },
      { type: "polen:app-call", id: "call-5", method: "connectors.call", args: { connectorId: "a", tool: "b" } },
      { type: "polen:app-call", id: "call-6", method: "window.alwaysOnTop", args: { on: true } },
      { type: "polen:app-call", id: "call-7", method: "storage.get", args: { key: "bad key" } },
      { type: "polen:app-call", id: "call-8", method: "storage.set", args: { key: "items" } },
    ]) {
      const parsed = previewStorageCall(message(data), frame);
      expect(parsed).toEqual({ id: data.id, error: "invalid_call" });
      const storage = host();
      expect(await answerStorageCall(storage, parsed!)).toEqual({
        type: "polen:app-result",
        id: data.id,
        ok: false,
        error: "invalid_call",
      });
      expect(storage.readData).not.toHaveBeenCalled();
      expect(storage.writeData).not.toHaveBeenCalled();
    }
  });
});

describe("answerStorageCall", () => {
  it("reads, writes and removes through the host", async () => {
    const storage = host();
    expect(await answerStorageCall(storage, previewStorageCall(message(get), frame)!)).toEqual({
      type: "polen:app-result",
      id: "call-1",
      ok: true,
      value: ["Milk"],
    });
    expect(await answerStorageCall(storage, previewStorageCall(message(set), frame)!)).toMatchObject({ ok: true });
    expect(storage.writeData).toHaveBeenCalledWith("items", ["Milk"]);
    const remove = { type: "polen:app-call", id: "call-9", method: "storage.remove", args: { key: "items" } };
    expect(await answerStorageCall(storage, previewStorageCall(message(remove), frame)!)).toMatchObject({ ok: true });
    expect(storage.removeData).toHaveBeenCalledWith("items");
  });

  it("answers null for an empty key and a clear error when the engine refuses", async () => {
    const empty = host({ readData: vi.fn(async () => Promise.reject(new ApiError(404, "not_found"))) });
    expect(await answerStorageCall(empty, previewStorageCall(message(get), frame)!)).toMatchObject({
      ok: true,
      value: null,
    });
    const full = host({ writeData: vi.fn(async () => Promise.reject(new ApiError(413, "storage_full"))) });
    expect(await answerStorageCall(full, previewStorageCall(message(set), frame)!)).toMatchObject({
      ok: false,
      error: "too_large",
    });
    const offline = host({ writeData: vi.fn(async () => Promise.reject(new ApiError(0, "offline"))) });
    expect(await answerStorageCall(offline, previewStorageCall(message(set), frame)!)).toMatchObject({
      ok: false,
      error: "failed",
    });
  });
});

describe("artifactStorageHost", () => {
  it("calls the data route of the artifact it was made for, never one named in the message", async () => {
    const fetched: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        fetched.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
        return init.method ? new Response(null, { status: 204 }) : Response.json({ value: ["Milk"] });
      }),
    );
    const storage = artifactStorageHost("art_groceries");
    expect(await storage.readData("items")).toEqual(["Milk"]);
    await storage.writeData("items", ["Milk", "Eggs"]);
    await storage.removeData("items");
    expect(fetched).toEqual([
      { url: "/api/artifacts/art_groceries/data/items", method: "GET", body: null },
      { url: "/api/artifacts/art_groceries/data/items", method: "PUT", body: { value: ["Milk", "Eggs"] } },
      { url: "/api/artifacts/art_groceries/data/items", method: "DELETE", body: null },
    ]);
  });

  it("reaches the shared data through the artifact's place in the company Drive", async () => {
    const fetched: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        fetched.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
        if (init.method === "PUT")
          return Response.json({ key: "ticket:1042", size: 1, updatedAt: "2026-11-30T12:00:00.000Z", updatedBy: null });
        if (init.method === "DELETE") return Response.json({ removed: true });
        if (url.includes("?"))
          return Response.json({
            keys: [{ key: "ticket:1042", size: 1, updatedAt: "2026-11-30T12:00:00.000Z", updatedBy: null }],
            bytes: 1,
          });
        return Response.json({ entry: null });
      }),
    );
    const shared = artifactStorageHost("art_queue").shared;
    expect(await shared.read("ticket:1042")).toBeNull();
    await shared.write("ticket:1042", 1);
    await shared.remove("ticket:1042");
    expect(await shared.list("ticket:")).toEqual(["ticket:1042"]);
    expect(fetched).toEqual([
      { url: "/api/drive/artifacts/art_queue/shared-data/ticket%3A1042", method: "GET", body: null },
      { url: "/api/drive/artifacts/art_queue/shared-data/ticket%3A1042", method: "PUT", body: { value: 1 } },
      { url: "/api/drive/artifacts/art_queue/shared-data/ticket%3A1042", method: "DELETE", body: null },
      { url: "/api/drive/artifacts/art_queue/shared-data?prefix=ticket%3A", method: "GET", body: null },
    ]);
  });
});
