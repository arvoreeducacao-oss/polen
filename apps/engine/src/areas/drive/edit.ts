import { createHash } from "node:crypto";
import {
  DriveItem,
  DriveVersion,
  canDo,
  isEditableFileMime,
  maxEditableImageBytes,
  renameEditableFiles,
  type DriveEdit,
  type DriveEditChoice,
  type DriveEditOpened,
  type ArtifactSummary,
  type DriveManifest,
  maxDriveEditVersions,
} from "@polen/shared";
import type { ChatRepository } from "../../chat/repository.ts";
import type { FileService } from "../../files/service.ts";
import { nowIso } from "../../ids.ts";
import type { ArtifactRepository } from "../work/artifacts/repository.ts";
import type { DriveClient, DriveFailureCode } from "./client.ts";
import type { DriveLinks, StoredLink } from "./links.ts";
import type { DriveSaver } from "./save.ts";

export type EditErrorCode = DriveFailureCode | "not_editable" | "too_large" | "not_saveable";

type Failure = { ok: false; status: number; error: EditErrorCode };

export type OpenEditResult = ({ ok: true } & DriveEditOpened) | Failure;

export type ResolveEditResult = { ok: true; edit: DriveEdit } | Failure;

type ArtifactManifest = Extract<DriveManifest, { kind: "artifact" }>;

type Downloaded = { ok: true; manifest: ArtifactManifest; bytes: Uint8Array } | Failure;

export const maxEditableBytes = 10 * 1024 * 1024;
const maxLinksPerItem = 20;

export class DriveEditor {
  private readonly client: DriveClient;
  private readonly links: DriveLinks;
  private readonly chats: ChatRepository;
  private readonly artifacts: ArtifactRepository;
  private readonly files: FileService;
  private readonly saver: DriveSaver | null;
  private readonly nudge: (artifactId: string) => void;

  constructor(deps: {
    client: DriveClient;
    links: DriveLinks;
    chats: ChatRepository;
    artifacts: ArtifactRepository;
    files: FileService;
    saver?: DriveSaver | null;
    nudge?: (artifactId: string) => void;
  }) {
    this.client = deps.client;
    this.links = deps.links;
    this.chats = deps.chats;
    this.artifacts = deps.artifacts;
    this.files = deps.files;
    this.saver = deps.saver ?? null;
    this.nudge = deps.nudge ?? (() => undefined);
  }

  async open(itemId: string): Promise<OpenEditResult> {
    const item = await this.client.request("GET", `/items/${itemId}`, DriveItem);
    if (!item.ok) return item;
    if (item.data.kind !== "artifact" || item.data.currentVersion < 1) {
      return { ok: false, status: 409, error: "not_editable" };
    }
    if (!canDo(item.data.access, "write", item.data.kind)) return { ok: false, status: 403, error: "not_editable" };

    for (const link of await this.links.forItem("artifact", itemId, maxLinksPerItem)) {
      const artifact = await this.artifacts.get(link.localId);
      if (artifact?.conversationId) {
        return { ok: true, conversationId: artifact.conversationId, artifactId: artifact.id };
      }
      await this.links.remove("artifact", link.localId);
    }

    const number = item.data.currentVersion;
    const downloaded = await this.download(itemId, number);
    if (!downloaded.ok) return downloaded;
    const { manifest, bytes } = downloaded;

    const conversation = await this.chats.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    await this.chats.updateConversation(conversation.id, { title: item.data.title });
    const image =
      manifest.artifactKind === "image"
        ? await this.files.save({
            name: manifest.content.name,
            mime: manifest.content.mediaType,
            bytes,
            conversationId: conversation.id,
          })
        : null;
    const text = image ? "" : await this.localContent(itemId, manifest, bytes, conversation.id);
    if (typeof text !== "string") return text;
    const artifact = await this.artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: item.data.title,
      kind: manifest.artifactKind,
      language: manifest.language,
      content: text,
      fileId: image?.id ?? null,
    });
    await this.links.put({
      kind: "artifact",
      localId: artifact.id,
      itemId,
      version: number,
      savedAt: nowIso(),
      includeAttachments: true,
      syncError: null,
      localVersion: String(artifact.latestVersion),
    });
    await this.links.mapVersion("artifact", artifact.id, String(artifact.latestVersion), number);
    return { ok: true, conversationId: conversation.id, artifactId: artifact.id };
  }

  async state(artifactId: string): Promise<DriveEdit | null> {
    const [link, artifact] = await Promise.all([
      this.links.get("artifact", artifactId),
      this.artifacts.get(artifactId),
    ]);
    if (!link || !artifact) return null;
    const ahead = String(artifact.latestVersion) !== link.localVersion;
    if (ahead && !link.syncError) this.nudge(artifactId);
    const versions = (await this.links.versionMap("artifact", artifactId, maxDriveEditVersions)).flatMap((entry) => {
      const local = Number(entry.local);
      return Number.isInteger(local) && local > 0 ? [{ local, drive: entry.drive }] : [];
    });
    return {
      itemId: link.itemId,
      artifactId,
      driveVersion: link.version,
      state:
        link.syncError === "version_conflict"
          ? "conflict"
          : link.syncError === "room_live"
            ? "live"
            : link.syncError
              ? "failed"
              : ahead
                ? "saving"
                : "saved",
      error: link.syncError,
      versions,
    };
  }

  async resolve(artifactId: string, choice: DriveEditChoice): Promise<ResolveEditResult> {
    const [link, artifact] = await Promise.all([
      this.links.get("artifact", artifactId),
      this.artifacts.get(artifactId),
    ]);
    if (!link || !artifact) return { ok: false, status: 404, error: "not_found" };
    const item = await this.client.request("GET", `/items/${link.itemId}`, DriveItem);
    if (!item.ok) return item;
    const latest = item.data.currentVersion;

    if (choice === "save_mine") {
      if (!this.saver) return { ok: false, status: 409, error: "not_saveable" };
      await this.links.put({ ...link, version: latest, syncError: null, localVersion: "" });
      const saved = await this.saver.save({
        kind: "artifact",
        id: artifactId,
        parentId: null,
        includeAttachments: link.includeAttachments,
      });
      if (!saved.ok) {
        await this.links.markFailed("artifact", artifactId, saved.error);
        return saved;
      }
    } else {
      const taken = await this.takeDrive(link, artifact, latest);
      if (!taken.ok) return taken;
    }
    const edit = await this.state(artifactId);
    return edit ? { ok: true, edit } : { ok: false, status: 404, error: "not_found" };
  }

  async follow(artifactId: string): Promise<ResolveEditResult> {
    const [link, artifact] = await Promise.all([
      this.links.get("artifact", artifactId),
      this.artifacts.get(artifactId),
    ]);
    if (!link || !artifact) return { ok: false, status: 404, error: "not_found" };
    const inStep = !link.syncError && String(artifact.latestVersion) === link.localVersion;
    if (inStep) {
      const item = await this.client.request("GET", `/items/${link.itemId}`, DriveItem);
      if (!item.ok) return item;
      if (item.data.currentVersion > link.version) {
        const taken = await this.takeDrive(link, artifact, item.data.currentVersion, true);
        if (!taken.ok) return taken;
      }
    }
    const edit = await this.state(artifactId);
    return edit ? { ok: true, edit } : { ok: false, status: 404, error: "not_found" };
  }

  private async takeDrive(
    link: StoredLink,
    artifact: ArtifactSummary,
    latest: number,
    onlyIfUnchanged = false,
  ): Promise<{ ok: true } | Failure> {
    const downloaded = await this.download(link.itemId, latest);
    if (!downloaded.ok) return downloaded;
    const image =
      downloaded.manifest.artifactKind === "image"
        ? await this.files.save({
            name: downloaded.manifest.content.name,
            mime: downloaded.manifest.content.mediaType,
            bytes: downloaded.bytes,
            conversationId: artifact.conversationId,
          })
        : null;
    const text = image
      ? ""
      : await this.localContent(link.itemId, downloaded.manifest, downloaded.bytes, artifact.conversationId);
    if (typeof text !== "string") return text;
    const updated = await this.artifacts.addVersion(artifact.id, {
      content: text,
      fileId: image?.id ?? null,
      ...(onlyIfUnchanged ? { afterVersion: artifact.latestVersion } : {}),
    });
    if (!updated) return onlyIfUnchanged ? { ok: true } : { ok: false, status: 404, error: "not_found" };
    await this.links.put({
      ...link,
      version: latest,
      savedAt: nowIso(),
      syncError: null,
      localVersion: String(updated.latestVersion),
    });
    await this.links.mapVersion("artifact", artifact.id, String(updated.latestVersion), latest);
    return { ok: true };
  }

  private async localContent(
    itemId: string,
    manifest: ArtifactManifest,
    bytes: Uint8Array,
    conversationId: string | null,
  ): Promise<string | Failure> {
    const text = new TextDecoder().decode(bytes);
    const renamed = new Map<string, string>();
    for (const file of manifest.files ?? []) {
      if (!isEditableFileMime(file.blob.mediaType) || file.blob.size > maxEditableImageBytes) continue;
      const local = await this.files.read(file.id);
      if (local && createHash("sha256").update(local.bytes).digest("hex") === file.blob.sha256) continue;
      const blob = await this.client.download(itemId, file.blob.sha256);
      if (!blob.ok) return blob;
      const saved = await this.files.save({
        name: file.blob.name,
        mime: file.blob.mediaType,
        bytes: blob.data,
        conversationId,
      });
      renamed.set(file.id, saved.id);
    }
    return renameEditableFiles(manifest.artifactKind, text, renamed);
  }

  private async download(itemId: string, number: number): Promise<Downloaded> {
    const version = await this.client.request("GET", `/items/${itemId}/versions/${number}`, DriveVersion);
    if (!version.ok) return version;
    const manifest = version.data.manifest;
    if (manifest.kind !== "artifact") return { ok: false, status: 409, error: "not_editable" };
    if (manifest.content.size > maxEditableBytes) return { ok: false, status: 413, error: "too_large" };
    const blob = await this.client.download(itemId, manifest.content.sha256);
    if (!blob.ok) return blob;
    return { ok: true, manifest, bytes: blob.data };
  }
}
