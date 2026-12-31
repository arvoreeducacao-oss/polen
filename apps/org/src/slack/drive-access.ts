import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  DriveSlackAccessAnswer,
  DriveSlackGrantAnswer,
  driveSlackAccessPath,
  driveSlackGrantPath,
  driveSlackPreviewImageUpstreamPath,
  type DriveSlackAccessRequest,
  type DriveSlackGrantRequest,
} from "@polen/shared";

const callTimeoutMs = 15_000;
const previewImageTimeoutMs = 45_000;
const maxPreviewImageBytes = 5_000_000;

export type SlackDriveAccess = {
  access: (input: DriveSlackAccessRequest) => Promise<DriveSlackAccessAnswer>;
  grant: (input: DriveSlackGrantRequest) => Promise<DriveSlackGrantAnswer>;
  previewImage: (token: string) => Promise<Uint8Array | null>;
};

export class DriveSlackClient implements SlackDriveAccess {
  private readonly driveUrl: string;
  private readonly driveKey: Buffer;
  private readonly fetchFn: typeof fetch;

  constructor(options: { driveUrl: string; driveKey: Buffer; fetch?: typeof fetch }) {
    this.driveUrl = new URL(options.driveUrl).origin;
    this.driveKey = options.driveKey;
    this.fetchFn = options.fetch ?? fetch;
  }

  async access(input: DriveSlackAccessRequest): Promise<DriveSlackAccessAnswer> {
    return DriveSlackAccessAnswer.parse(await this.post(driveSlackAccessPath, input));
  }

  async grant(input: DriveSlackGrantRequest): Promise<DriveSlackGrantAnswer> {
    return DriveSlackGrantAnswer.parse(await this.post(driveSlackGrantPath, input));
  }

  async previewImage(token: string): Promise<Uint8Array | null> {
    const query = new URLSearchParams({ t: token }).toString();
    const response = await this.fetchFn(`${this.driveUrl}${driveSlackPreviewImageUpstreamPath}?${query}`, {
      redirect: "error",
      signal: AbortSignal.timeout(previewImageTimeoutMs),
    });
    if (!response.ok || response.headers.get("content-type") !== "image/png") return null;
    const size = Number(response.headers.get("content-length"));
    if (Number.isFinite(size) && size > maxPreviewImageBytes) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > maxPreviewImageBytes ? null : bytes;
  }

  private async post(path: string, input: DriveSlackAccessRequest | DriveSlackGrantRequest): Promise<unknown> {
    const body = JSON.stringify(input);
    const response = await this.fetchFn(`${this.driveUrl}${path}`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        ...deviceHeaders(
          signDeviceCall({
            key: this.driveKey,
            device: { kind: "service", name: "org" },
            method: "POST",
            target: path,
            body,
          }),
        ),
      },
      redirect: "error",
      signal: AbortSignal.timeout(callTimeoutMs),
    });
    if (!response.ok) throw new Error(`drive_${response.status}`);
    return response.json();
  }
}
