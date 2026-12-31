import { createHash } from "node:crypto";
import type { z } from "zod";
import { DriveBlobUpload, DriveError, maxDriveFileBytes, type DriveErrorCode } from "@polen/shared";
import { readCapped } from "../../net/read-capped.ts";
import { deviceHeaders } from "@polen/identity/device";

export const driveApiPrefix = "/drive/api";

export type DriveSigner = (method: string, target: string, body: string | Uint8Array) => string;

export type DriveFailureCode = DriveErrorCode | "unreachable";

export type DriveResult<T> = { ok: true; data: T } | { ok: false; status: number; error: DriveFailureCode };

export const desktopDrivePrefix = "/gateway/drive/api";

export type DriveEndpoint = { origin: string; fetchPrefix: string; sign: DriveSigner };

type DriveTransport = { fetch?: typeof fetch; timeoutMs?: number; downloadTimeoutMs?: number };

export type DriveClientOptions =
  | (DriveTransport & { baseUrl: string; sign: DriveSigner })
  | (DriveTransport & { endpoint: () => DriveEndpoint | null });

type Content = { body: string | Uint8Array; contentType: string };

const unreachable = { ok: false, status: 503, error: "unreachable" } as const;
const invalid = { ok: false, status: 502, error: "invalid" } as const;
const signedOut = { ok: false, status: 401, error: "signed_out" } as const;
const revoked = { ok: false, status: 401, error: "device_revoked" } as const;

type Sent = { ok: true; response: Response } | typeof unreachable | typeof signedOut | typeof revoked;

async function failureOf(response: Response): Promise<{ ok: false; status: number; error: DriveFailureCode }> {
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return invalid;
  }
  const failure = DriveError.safeParse(json);
  return { ok: false, status: response.status, error: failure.success ? failure.data.error : "invalid" };
}

export class DriveClient {
  private readonly endpoint: () => DriveEndpoint | null;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly downloadTimeoutMs: number;
  private readonly answerListeners = new Set<() => void>();

  constructor(options: DriveClientOptions) {
    if ("endpoint" in options) {
      this.endpoint = options.endpoint;
    } else {
      const fixed = { origin: new URL(options.baseUrl).origin, fetchPrefix: driveApiPrefix, sign: options.sign };
      this.endpoint = () => fixed;
    }
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? 60_000;
  }

  connected(): boolean {
    return this.endpoint() !== null;
  }

  onAnswer(listener: () => void): () => void {
    this.answerListeners.add(listener);
    return () => {
      this.answerListeners.delete(listener);
    };
  }

  private answered(): void {
    for (const listener of this.answerListeners) {
      try {
        listener();
      } catch {
        continue;
      }
    }
  }

  async request<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    payload?: unknown,
    options: { timeoutMs?: number } = {},
  ): Promise<DriveResult<T>> {
    const content = payload === undefined ? null : { body: JSON.stringify(payload), contentType: "application/json" };
    return this.send(method, path, schema, content, options.timeoutMs ?? this.timeoutMs);
  }

  async upload(sha256: string, bytes: Uint8Array): Promise<DriveResult<DriveBlobUpload>> {
    return this.send(
      "PUT",
      `/blobs/${sha256}`,
      DriveBlobUpload,
      { body: bytes, contentType: "application/octet-stream" },
      this.timeoutMs,
    );
  }

  async download(itemId: string, sha256: string): Promise<DriveResult<Uint8Array>> {
    const sent = await this.fetchSigned("GET", `/items/${itemId}/blobs/${sha256}`, null, this.downloadTimeoutMs);
    if (!sent.ok) return sent;
    const response = sent.response;
    if (!response.ok) return failureOf(response);
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > maxDriveFileBytes) {
      await response.body?.cancel();
      return invalid;
    }
    let bytes: Uint8Array | null;
    try {
      bytes = await readCapped(response.body, maxDriveFileBytes);
    } catch {
      return unreachable;
    }
    if (!bytes) return invalid;
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) return invalid;
    return { ok: true, data: bytes };
  }

  async bytes(path: string, maxBytes: number): Promise<DriveResult<{ bytes: Uint8Array; type: string }>> {
    const sent = await this.fetchSigned("GET", path, null, this.downloadTimeoutMs);
    if (!sent.ok) return sent;
    const response = sent.response;
    if (!response.ok) return failureOf(response);
    if (Number(response.headers.get("content-length") ?? "0") > maxBytes) {
      await response.body?.cancel();
      return invalid;
    }
    let bytes: Uint8Array | null;
    try {
      bytes = await readCapped(response.body, maxBytes);
    } catch {
      return unreachable;
    }
    if (!bytes) return invalid;
    return { ok: true, data: { bytes, type: response.headers.get("content-type") ?? "application/octet-stream" } };
  }

  private async fetchSigned(method: string, path: string, content: Content | null, timeoutMs: number): Promise<Sent> {
    const endpoint = this.endpoint();
    if (!endpoint) return signedOut;
    const target = `${driveApiPrefix}${path}`;
    let header: string;
    try {
      header = endpoint.sign(method, target, content?.body ?? "");
    } catch {
      return revoked;
    }
    try {
      const response = await this.fetchImpl(`${endpoint.origin}${endpoint.fetchPrefix}${path}`, {
        method,
        headers: {
          ...deviceHeaders(header),
          ...(content ? { "content-type": content.contentType } : {}),
        },
        ...(content ? { body: content.body } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) this.answered();
      return { ok: true, response };
    } catch {
      return unreachable;
    }
  }

  private async send<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    content: Content | null,
    timeoutMs: number,
  ): Promise<DriveResult<T>> {
    const sent = await this.fetchSigned(method, path, content, timeoutMs);
    if (!sent.ok) return sent;
    const response = sent.response;
    if (!response.ok) return failureOf(response);
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return invalid;
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) return invalid;
    return { ok: true, data: parsed.data };
  }
}
