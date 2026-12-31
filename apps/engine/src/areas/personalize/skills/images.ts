import { createHash } from "node:crypto";
import { z } from "zod";
import { polenFileIdPattern, polenFileUrl } from "@polen/shared";
import type { FileService } from "../../../files/service.ts";
import type { SettingsService } from "../../../settings/service.ts";

const settingsKey = "skill_image_files";
const maxRemembered = 500;
export const maxReadyImages = 20;

const imageMimes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function skillImageMime(path: string): string | null {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return imageMimes[extension] ?? null;
}

export function placeImageHint(fileId: string): string {
  return `src="${polenFileUrl(fileId)}" in a deck or design, or ![caption](${polenFileUrl(fileId)}) in a document`;
}

export type ReadyImage = { path: string; fileId: string };

const Remembered = z.object({
  files: z
    .array(z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), fileId: z.string().regex(polenFileIdPattern) }))
    .max(maxRemembered)
    .default([]),
});

export type SkillImageStore = Pick<FileService, "save" | "get">;

export class SkillImageFiles {
  private readonly files: SkillImageStore;
  private readonly settings: SettingsService;
  private readonly verified = new Map<string, string>();
  private readonly pending = new Map<string, Promise<string | null>>();
  private writes: Promise<void> = Promise.resolve();

  constructor(options: { files: SkillImageStore; settings: SettingsService }) {
    this.files = options.files;
    this.settings = options.settings;
  }

  async fileId(path: string, bytes: Uint8Array): Promise<string | null> {
    const mime = skillImageMime(path);
    if (!mime) return null;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const known = this.verified.get(sha256);
    if (known && (await this.exists(known))) return known;
    const running = this.pending.get(sha256);
    if (running) return running;
    const work = this.store(sha256, path, mime, bytes).finally(() => this.pending.delete(sha256));
    this.pending.set(sha256, work);
    return work;
  }

  async ready(paths: string[], read: (path: string) => Promise<Uint8Array | null>): Promise<ReadyImage[]> {
    const images = paths.filter((path) => skillImageMime(path) !== null).slice(0, maxReadyImages);
    const found = await Promise.all(
      images.map(async (path) => {
        const bytes = await read(path).catch(() => null);
        const fileId = bytes ? await this.fileId(path, bytes) : null;
        return fileId ? { path, fileId } : null;
      }),
    );
    return found.filter((image): image is ReadyImage => image !== null);
  }

  private async store(sha256: string, path: string, mime: string, bytes: Uint8Array): Promise<string | null> {
    const remembered = (await this.settings.read(settingsKey, Remembered)).files;
    const previous = remembered.find((entry) => entry.sha256 === sha256);
    if (previous && (await this.exists(previous.fileId))) {
      this.verified.set(sha256, previous.fileId);
      return previous.fileId;
    }
    const name = path.slice(path.lastIndexOf("/") + 1);
    const saved = await this.files.save({ name, mime, bytes, origin: "skill" }).catch(() => null);
    if (!saved) return null;
    this.verified.set(sha256, saved.id);
    await this.remember(sha256, saved.id);
    return saved.id;
  }

  private async exists(fileId: string): Promise<boolean> {
    return Boolean(await this.files.get(fileId).catch(() => null));
  }

  private remember(sha256: string, fileId: string): Promise<void> {
    this.writes = this.writes
      .then(async () => {
        const kept = (await this.settings.read(settingsKey, Remembered)).files.filter(
          (entry) => entry.sha256 !== sha256,
        );
        await this.settings.write(settingsKey, { files: [...kept, { sha256, fileId }].slice(-maxRemembered) });
      })
      .catch(() => undefined);
    return this.writes;
  }
}
