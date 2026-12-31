import {
  LocalDictationReply,
  localDictationFiles,
  type LocalDictationDevice,
  type LocalDictationRequest,
  type SpokenLanguage,
} from "@polen/shared";
import {
  localModelCacheName,
  localModelFileUrl,
  mixToMono,
  preparedFraction,
  whisperSampleRate,
} from "./local-dictation.ts";

const idleMs = 10 * 60_000;

type GpuAdapter = { features: { has: (feature: string) => boolean } };
type GpuNavigator = Navigator & { gpu?: { requestAdapter: () => Promise<GpuAdapter | null> } };

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void };

export function supportsLocalDictation(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof WebAssembly !== "undefined" &&
    typeof OfflineAudioContext !== "undefined" &&
    typeof MediaRecorder !== "undefined"
  );
}

let deviceCheck: Promise<LocalDictationDevice> | null = null;

export function localDictationDevice(): Promise<LocalDictationDevice> {
  deviceCheck ??= (async () => {
    const gpu = (navigator as GpuNavigator).gpu;
    if (!gpu) return "wasm";
    const adapter = await gpu.requestAdapter().catch(() => null);
    return adapter?.features.has("shader-f16") ? "webgpu" : "wasm";
  })();
  return deviceCheck;
}

export async function localModelOnDevice(device: LocalDictationDevice): Promise<boolean> {
  try {
    if (typeof caches === "undefined") return false;
    const cache = await caches.open(localModelCacheName);
    const found = await Promise.all(
      localDictationFiles(device).map((file) => cache.match(localModelFileUrl(window.location.origin, file.path))),
    );
    return found.every(Boolean);
  } catch {
    return false;
  }
}

export async function decodeForWhisper(audio: Blob): Promise<Float32Array<ArrayBuffer>> {
  const context = new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate: whisperSampleRate });
  const decoded = await context.decodeAudioData(await audio.arrayBuffer());
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
  return mixToMono(channels);
}

class LocalTranscriber {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private settle: { resolve: () => void; reject: (error: Error) => void } | null = null;
  private readonly loaded = new Map<string, number>();
  private device: LocalDictationDevice = "wasm";
  private readonly watchers = new Set<(fraction: number) => void>();
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private idle: ReturnType<typeof setTimeout> | null = null;

  get isReady(): boolean {
    return this.worker !== null && this.settle === null && this.ready !== null;
  }

  prepare(device: LocalDictationDevice, onProgress?: (fraction: number) => void): Promise<void> {
    this.keepAlive();
    if (onProgress) this.watchers.add(onProgress);
    if (!this.ready) {
      this.device = device;
      this.ready = new Promise<void>((resolve, reject) => {
        this.settle = { resolve, reject };
      });
      this.ready.catch(() => undefined);
      this.send({ type: "prepare", device });
    }
    const ready = this.ready;
    if (onProgress) {
      const forget = () => this.watchers.delete(onProgress);
      ready.then(forget, forget);
    }
    return ready;
  }

  async transcribe(audio: Float32Array<ArrayBuffer>, fallback: SpokenLanguage): Promise<string> {
    await this.prepare(await localDictationDevice());
    this.keepAlive();
    const id = this.nextId++;
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ type: "transcribe", id, audio, fallback }, [audio.buffer]);
    });
  }

  private send(message: LocalDictationRequest, transfer: Transferable[] = []): void {
    this.ensureWorker().postMessage(message, transfer);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./whisper-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<unknown>) => this.receive(event.data);
    worker.onerror = () => this.shutDown(new Error("worker_crashed"));
    this.worker = worker;
    return worker;
  }

  private receive(data: unknown): void {
    const reply = LocalDictationReply.safeParse(data);
    if (!reply.success) return;
    const message = reply.data;
    if (message.type === "progress") {
      this.loaded.set(message.file, message.loaded);
      const fraction = preparedFraction(this.loaded, this.device);
      for (const watcher of this.watchers) watcher(fraction);
    } else if (message.type === "ready") {
      this.settle?.resolve();
      this.settle = null;
    } else if (message.type === "unavailable") {
      this.shutDown(new Error("model_unavailable"));
    } else {
      const waiting = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.type === "transcribed") waiting?.resolve(message.text);
      else waiting?.reject(new Error("transcription_failed"));
    }
  }

  private keepAlive(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.pending.size === 0 && this.settle === null) this.shutDown(new Error("idle"));
      else this.keepAlive();
    }, idleMs);
  }

  private shutDown(reason: Error): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.worker?.terminate();
    this.worker = null;
    this.settle?.reject(reason);
    this.settle = null;
    this.ready = null;
    this.loaded.clear();
    for (const waiting of this.pending.values()) waiting.reject(reason);
    this.pending.clear();
  }
}

export const localTranscriber = new LocalTranscriber();
