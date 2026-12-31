import { Hono } from "hono";
import {
  DesktopReleaseManifest,
  DesktopReleaseStatus,
  desktopDownloadUrl,
  desktopReleaseDrivePath,
  desktopReleaseManifestFile,
  maxDesktopReleaseManifestBytes,
} from "@polen/shared";
import type { DriveClient } from "../areas/drive/client.ts";
import { readCapped } from "../net/read-capped.ts";

export const desktopReleaseFreshMs = 6 * 60 * 60 * 1000;
export const desktopReleaseRetryMs = 15 * 60 * 1000;
const requestTimeoutMs = 10_000;

type Source = "company" | "public";

type Remembered = { manifest: DesktopReleaseManifest | null; until: number; source: Source };

export type DesktopReleaseDrive = Pick<DriveClient, "connected" | "request">;

export class DesktopReleaseCheck {
  private readonly drive: DesktopReleaseDrive | null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private remembered: Remembered | null = null;
  private loading: Promise<DesktopReleaseManifest | null> | null = null;

  constructor(options: { drive?: DesktopReleaseDrive | null; fetch?: typeof fetch; now?: () => number } = {}) {
    this.drive = options.drive ?? null;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  latest(): Promise<DesktopReleaseManifest | null> {
    const source: Source = this.drive?.connected() ? "company" : "public";
    const remembered = this.remembered?.source === source ? this.remembered : null;
    if (remembered && remembered.until > this.now()) return Promise.resolve(remembered.manifest);
    this.loading ??= this.load(source, remembered).finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async load(source: Source, before: Remembered | null): Promise<DesktopReleaseManifest | null> {
    const fetched = await (source === "company" ? this.fromCompany() : this.fromPublicRelease()).catch(() => null);
    if (fetched === null) {
      const manifest = before?.manifest ?? null;
      this.remembered = { manifest, until: this.now() + desktopReleaseRetryMs, source };
      return manifest;
    }
    const manifest = fetched === "missing" ? null : fetched;
    this.remembered = { manifest, until: this.now() + desktopReleaseFreshMs, source };
    return manifest;
  }

  private async fromCompany(): Promise<DesktopReleaseManifest | "missing" | null> {
    if (!this.drive) return null;
    const answer = await this.drive.request("GET", desktopReleaseDrivePath, DesktopReleaseStatus);
    if (!answer.ok) return null;
    return answer.data.latest ?? "missing";
  }

  private async fromPublicRelease(): Promise<DesktopReleaseManifest | "missing" | null> {
    const response = await this.fetchImpl(desktopDownloadUrl(desktopReleaseManifestFile), {
      headers: { accept: "application/json" },
      redirect: "follow",
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return response.status === 404 ? "missing" : null;
    }
    const bytes = await readCapped(response.body, maxDesktopReleaseManifestBytes);
    if (!bytes) return null;
    const parsed = DesktopReleaseManifest.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    return parsed.success ? parsed.data : null;
  }
}

export function desktopReleaseRoutes(check: DesktopReleaseCheck): Hono {
  const app = new Hono();
  app.get("/", async (c) => c.json(DesktopReleaseStatus.parse({ latest: await check.latest() })));
  return app;
}
