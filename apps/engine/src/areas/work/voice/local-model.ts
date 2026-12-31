import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { localDictationModel, type LocalDictationModelFile } from "@polen/shared";

const modelSource = "https://huggingface.co";
const byteRange = /^bytes=(\d+)-(\d*)$/;

type LocalModelFile = LocalDictationModelFile & { key: string };

export type LocalModel = { repo: string; revision: string; files: readonly LocalDictationModelFile[] };

function fileHeaders(file: LocalModelFile, bytes: number): Record<string, string> {
  return {
    "content-type": file.path.endsWith(".json") ? "application/json" : "application/octet-stream",
    "content-length": String(bytes),
    "cache-control": "private, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "accept-ranges": "bytes",
  };
}

export class LocalModelStore {
  private readonly dir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly model: LocalModel;
  private readonly files: Map<string, LocalModelFile>;

  constructor(options: { dir: string; fetch?: typeof fetch; model?: LocalModel }) {
    this.dir = options.dir;
    this.fetchImpl = options.fetch ?? fetch;
    this.model = options.model ?? localDictationModel;
    this.files = new Map(
      this.model.files.map((file) => {
        const key = `${this.model.revision}/${this.model.repo}/${file.path}`;
        return [key, { ...file, key }];
      }),
    );
  }

  async serve(requested: string, range: string | undefined): Promise<Response> {
    const file = this.files.get(requested);
    if (!file) return new Response("Not found", { status: 404 });
    const target = join(this.dir, file.key);
    const saved = await stat(target).catch(() => null);
    if (saved?.isFile() && saved.size === file.bytes) return await this.fromDisk(file, target, range);
    if (range !== undefined) return this.rangeFromSource(file, range);
    return this.download(file, target);
  }

  private sourceUrl(file: LocalModelFile): string {
    return `${modelSource}/${this.model.repo}/resolve/${this.model.revision}/${file.path}`;
  }

  private async fromDisk(file: LocalModelFile, target: string, range: string | undefined): Promise<Response> {
    if (range === undefined) {
      return new Response(new Uint8Array(await readFile(target)), { headers: fileHeaders(file, file.bytes) });
    }
    const match = byteRange.exec(range);
    const start = match ? Number(match[1]) : Number.NaN;
    const end = match ? Math.min(match[2] ? Number(match[2]) : file.bytes - 1, file.bytes - 1) : Number.NaN;
    if (!(start <= end)) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.bytes}` } });
    }
    const handle = await open(target, "r");
    try {
      const slice = new Uint8Array(end - start + 1);
      await handle.read(slice, 0, slice.byteLength, start);
      return new Response(slice, {
        status: 206,
        headers: { ...fileHeaders(file, slice.byteLength), "content-range": `bytes ${start}-${end}/${file.bytes}` },
      });
    } finally {
      await handle.close();
    }
  }

  private async rangeFromSource(file: LocalModelFile, range: string): Promise<Response> {
    if (!byteRange.test(range)) return new Response(null, { status: 416 });
    const upstream = await this.fetchImpl(this.sourceUrl(file), { headers: { range } }).catch(() => null);
    const contentRange = upstream?.headers.get("content-range");
    if (!upstream || upstream.status !== 206 || !contentRange || !upstream.body) {
      await upstream?.body?.cancel();
      return new Response("Model unavailable", { status: 502 });
    }
    const length = Number(upstream.headers.get("content-length") ?? "0");
    return new Response(upstream.body, {
      status: 206,
      headers: { ...fileHeaders(file, length), "content-range": contentRange },
    });
  }

  private async download(file: LocalModelFile, target: string): Promise<Response> {
    const upstream = await this.fetchImpl(this.sourceUrl(file)).catch(() => null);
    if (!upstream || upstream.status !== 200 || !upstream.body) {
      await upstream?.body?.cancel();
      return new Response("Model unavailable", { status: 502 });
    }
    await mkdir(dirname(target), { recursive: true });
    const partial = `${target}.${randomUUID()}.part`;
    const handle = await open(partial, "w");
    const reader = upstream.body.getReader();
    const hash = createHash("sha256");
    let received = 0;
    let held: Uint8Array | null = null;
    const discard = async () => {
      await handle.close().catch(() => undefined);
      await rm(partial, { force: true });
    };
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await reader.read().catch(() => ({ done: true as const, value: undefined }));
        if (!done) {
          received += value.byteLength;
          if (received > file.bytes) {
            await reader.cancel().catch(() => undefined);
            await discard();
            controller.error(new Error("The model file is larger than expected"));
            return;
          }
          hash.update(value);
          await handle.write(value);
          if (held) controller.enqueue(held);
          held = value;
          return;
        }
        await handle.close();
        if (received !== file.bytes || hash.digest("hex") !== file.sha256) {
          await rm(partial, { force: true });
          controller.error(new Error("The model file does not match its checksum"));
          return;
        }
        await rename(partial, target);
        if (held) controller.enqueue(held);
        controller.close();
      },
      async cancel() {
        await reader.cancel().catch(() => undefined);
        await discard();
      },
    });
    return new Response(body, { headers: fileHeaders(file, file.bytes) });
  }
}
