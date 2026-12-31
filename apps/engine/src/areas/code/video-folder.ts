import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  builtInFontsBesides,
  htmlDeckFontFiles,
  htmlDeckFontsUsed,
  htmlDeckText,
  editableSoundMime,
  isEditablePictureMime,
  mentionsFontFamily,
  videoMaterial,
  videoPictureIds,
  videoSoundIds,
  type CompanyFont,
  type Video,
  type VideoRenderPicture,
} from "@polen/shared";
import type { CompanyClient } from "../../company/client.ts";
import type { FileService } from "../../files/service.ts";
import { fileReadLimit, type FileHost } from "../../workspace-host/index.ts";
import { videoPage, type VideoPageFont } from "../work/editable/video/video-page.ts";
import { quoted } from "./video-recorder.ts";

const pageName = "index.html";

export class MissingVideoImage extends Error {
  constructor(id: string) {
    super(`The file ${id} of this video is gone.`);
    this.name = "MissingVideoImage";
  }
}

export type VideoPictures = Record<string, VideoRenderPicture>;

export type VideoSources = {
  drivePicture?: (itemId: string, sha256: string) => Promise<Uint8Array | null>;
  files: Pick<FileService, "read">;
  company: Pick<CompanyClient, "fonts" | "skillFile">;
};

type Asset = { path: string; bytes: Uint8Array };

const resolveFile = createRequire(import.meta.url).resolve;

async function fontsOf(video: Video, company: VideoSources["company"]): Promise<(VideoPageFont & Asset)[]> {
  const deck = videoMaterial(video);
  const text = htmlDeckText(deck);
  const listed = await company.fonts().catch((): CompanyFont[] => []);
  const own = await Promise.all(
    listed
      .filter((font) => mentionsFontFamily(text, font.family))
      .map(async ({ family, weight, style, skillId, sha256 }) => {
        const bytes = await company.skillFile(skillId, sha256).catch(() => null);
        return bytes ? [{ family, weight, style, bytes }] : [];
      }),
  );
  const found = own.flat();
  const builtIn = await Promise.all(
    builtInFontsBesides(htmlDeckFontsUsed(deck), found).flatMap((family) =>
      htmlDeckFontFiles[family].map(async ({ file, weight, style }) => ({
        family,
        weight,
        style,
        bytes: await readFile(resolveFile(file)),
      })),
    ),
  );
  return [...found, ...builtIn].map((font, index) => ({ ...font, path: `fonts/${index + 1}` }));
}

const isSound = (mime: string) => mime === editableSoundMime;

async function ownFile(
  id: string,
  files: VideoSources["files"],
  fits: (mime: string) => boolean,
): Promise<Uint8Array | null> {
  const stored = await files.read(id);
  return stored && fits(stored.file.mime) ? stored.bytes : null;
}

async function filesOf(
  ids: readonly string[],
  place: string,
  fits: (mime: string) => boolean,
  sources: VideoSources,
  pictures: VideoPictures,
): Promise<(Asset & { id: string })[]> {
  return Promise.all(
    ids.map(async (id) => {
      const shared = pictures[id];
      const bytes = shared
        ? await sources.drivePicture?.(shared.itemId, shared.sha256)
        : await ownFile(id, sources.files, fits);
      if (!bytes) throw new MissingVideoImage(id);
      return { id, path: `${place}/${id}`, bytes };
    }),
  );
}

async function write(host: FileHost, folder: string, { path, bytes }: Asset): Promise<string | null> {
  if (bytes.byteLength <= fileReadLimit) {
    await host.writeFile(join(folder, path), Buffer.from(bytes));
    return null;
  }
  const parts: string[] = [];
  for (let start = 0; start < bytes.byteLength; start += fileReadLimit) {
    const part = `${path}.${parts.length + 1}`;
    await host.writeFile(join(folder, part), Buffer.from(bytes.subarray(start, start + fileReadLimit)));
    parts.push(part);
  }
  return `cat ${parts.map(quoted).join(" ")} > ${quoted(path)}`;
}

export async function writeVideoFolder(
  video: Video,
  folder: string,
  host: FileHost,
  sources: VideoSources,
  { pictures = {}, heard = false }: { pictures?: VideoPictures; heard?: boolean } = {},
): Promise<{ page: string; before?: string }> {
  const [fonts, images, sounds] = await Promise.all([
    fontsOf(video, sources.company),
    filesOf(videoPictureIds(video), "images", isEditablePictureMime, sources, pictures),
    filesOf(heard ? videoSoundIds(video) : [], "sounds", isSound, sources, pictures),
  ]);
  for (const place of [folder, ...["fonts", "images", "sounds"].map((name) => join(folder, name))]) {
    await host.mkdir(place, { recursive: true });
  }
  const pathsOf = (assets: readonly { id: string; path: string }[]) =>
    new Map(assets.map(({ id, path }) => [id, path]));
  const page = videoPage(video, pathsOf(images), fonts, pathsOf(sounds));
  const joins: string[] = [];
  for (const asset of [{ path: pageName, bytes: Buffer.from(page) }, ...fonts, ...images, ...sounds]) {
    const joined = await write(host, folder, asset);
    if (joined) joins.push(joined);
  }
  return { page: pageName, ...(joins.length > 0 ? { before: joins.join(" && ") } : {}) };
}
