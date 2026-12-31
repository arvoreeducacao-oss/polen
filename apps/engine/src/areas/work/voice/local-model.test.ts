import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { localDictationModel } from "@polen/shared";
import { LocalModelStore, type LocalModel } from "./local-model.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const weights = new TextEncoder().encode("northwind encoder weights");
const model: LocalModel = {
  repo: "northwind/speech-tiny",
  revision: "abc123",
  files: [
    {
      path: "onnx/encoder.onnx",
      bytes: weights.byteLength,
      sha256: createHash("sha256").update(weights).digest("hex"),
      devices: ["wasm"],
    },
  ],
};
const served = "abc123/northwind/speech-tiny/onnx/encoder.onnx";

function setup(answer: (url: string, init?: RequestInit) => Response) {
  const dir = mkdtempSync(join(tmpdir(), "polen-models-"));
  folders.push(dir);
  const calls: { url: string; range: string | null }[] = [];
  const store = new LocalModelStore({
    dir,
    model,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, range: new Headers(init?.headers).get("range") });
      return answer(url, init);
    }) as typeof fetch,
  });
  return { dir, store, calls };
}

describe("local dictation model", () => {
  it("pins the model to a revision and lists every file with its checksum", () => {
    expect(localDictationModel.revision).toMatch(/^[0-9a-f]{40}$/);
    for (const file of localDictationModel.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.bytes).toBeGreaterThan(0);
    }
  });

  it("downloads a file once, checks it and serves it from disk afterwards", async () => {
    const { dir, store, calls } = setup(() => new Response(weights));
    const first = await store.serve(served, undefined);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-length")).toBe(String(weights.byteLength));
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(weights);
    expect(calls).toEqual([
      { url: "https://huggingface.co/northwind/speech-tiny/resolve/abc123/onnx/encoder.onnx", range: null },
    ]);
    expect(readFileSync(join(dir, served))).toEqual(Buffer.from(weights));

    const again = await store.serve(served, undefined);
    expect(new Uint8Array(await again.arrayBuffer())).toEqual(weights);
    expect(calls).toHaveLength(1);
  });

  it("refuses a download that does not match its checksum and keeps nothing", async () => {
    const { dir, store } = setup(() => new Response(new TextEncoder().encode("northwind encoder weightz")));
    const response = await store.serve(served, undefined);
    await expect(response.arrayBuffer()).rejects.toThrow();
    expect(existsSync(join(dir, served))).toBe(false);
    expect(readdirSync(join(dir, "abc123/northwind/speech-tiny/onnx"))).toEqual([]);
  });

  it("answers byte ranges from disk, and from the source before the file is saved", async () => {
    const { store, calls } = setup((_url, init) =>
      new Headers(init?.headers).get("range")
        ? new Response(weights.slice(0, 1), {
            status: 206,
            headers: { "content-range": `bytes 0-0/${weights.byteLength}`, "content-length": "1" },
          })
        : new Response(weights),
    );
    const early = await store.serve(served, "bytes=0-0");
    expect(early.status).toBe(206);
    expect(early.headers.get("content-range")).toBe(`bytes 0-0/${weights.byteLength}`);
    expect(calls[0]?.range).toBe("bytes=0-0");

    await (await store.serve(served, undefined)).arrayBuffer();
    const saved = await store.serve(served, "bytes=0-8");
    expect(saved.status).toBe(206);
    expect(saved.headers.get("content-range")).toBe(`bytes 0-8/${weights.byteLength}`);
    expect(new TextDecoder().decode(await saved.arrayBuffer())).toBe("northwind");
    expect(calls).toHaveLength(2);
    expect((await store.serve(served, "lines=1")).status).toBe(416);
  });

  it("serves only the files of the pinned model and says when the source is down", async () => {
    const { store, calls } = setup(() => new Response("gone", { status: 503 }));
    expect((await store.serve("abc123/northwind/speech-tiny/../../secrets.json", undefined)).status).toBe(404);
    expect((await store.serve("main/northwind/speech-tiny/onnx/encoder.onnx", undefined)).status).toBe(404);
    expect(calls).toHaveLength(0);
    expect((await store.serve(served, undefined)).status).toBe(502);
  });
});
