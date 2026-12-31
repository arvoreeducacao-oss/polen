import { createHash } from "node:crypto";
import {
  DriveItem,
  DriveManifest,
  artifactFileName,
  documentMentionIds,
  documentSpec,
  editableFileIds,
  isEditableFileMime,
  maxDriveArtifactFiles,
  maxDriveBlobBytes,
  maxDriveNewMentions,
  parseEditableContent,
  type DriveArtifactFile,
  type DriveBlobRef,
  type DriveLink,
  type DriveVersionMadeBy,
  type DriveMessage,
  type DriveSaveBody,
  type MessagePart,
} from "@polen/shared";
import type { ChatRepository } from "../../chat/repository.ts";
import type { FileService } from "../../files/service.ts";
import { nowIso } from "../../ids.ts";
import type { ArtifactRepository } from "../work/artifacts/repository.ts";
import type { DriveClient, DriveFailureCode } from "./client.ts";
import { publicLink, type DriveLinks, type StoredLink } from "./links.ts";

export type SaveErrorCode = DriveFailureCode | "not_saveable" | "too_large";

export type SaveResult =
  { ok: true; item: DriveItem | null; link: DriveLink } | { ok: false; status: number; error: SaveErrorCode };

type Prepared = {
  ok: true;
  title: string;
  manifest: DriveManifest;
  blobs: Map<string, Uint8Array>;
  localVersion: string;
  madeBy?: DriveVersionMadeBy;
};
type Failure = Extract<SaveResult, { ok: false }>;

const textMediaTypes: Record<string, string> = {
  md: "text/markdown",
  html: "text/html",
  svg: "image/svg+xml",
  json: "application/json",
};

const maxTitleLength = 200;
const maxModelLabelLength = 120;
const maxConversationAttachments = 50;

function fail(status: number, error: SaveErrorCode): Failure {
  return { ok: false, status, error };
}

function blobRef(bytes: Uint8Array, name: string, mediaType: string): DriveBlobRef {
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.byteLength,
    mediaType: mediaType.slice(0, 200) || "application/octet-stream",
    name: name.trim().slice(0, 255) || "file",
  };
}

function titleOf(title: string, fallback: string): string {
  return title.trim().slice(0, maxTitleLength) || fallback;
}

function textOf(parts: MessagePart[]): string {
  return parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
}

export class DriveSaver {
  private readonly client: DriveClient;
  private readonly links: DriveLinks;
  private readonly chats: ChatRepository;
  private readonly artifacts: ArtifactRepository;
  private readonly files: FileService;

  constructor(deps: {
    client: DriveClient;
    links: DriveLinks;
    chats: ChatRepository;
    artifacts: ArtifactRepository;
    files: FileService;
  }) {
    this.client = deps.client;
    this.links = deps.links;
    this.chats = deps.chats;
    this.artifacts = deps.artifacts;
    this.files = deps.files;
  }

  async save(request: DriveSaveBody, options: { onlyIfChanged?: boolean } = {}): Promise<SaveResult> {
    const prepared =
      request.kind === "artifact"
        ? await this.artifact(request.id)
        : request.kind === "file"
          ? await this.file(request.id)
          : await this.conversation(request.id, request.includeAttachments);
    if (!prepared.ok) return prepared;
    const link = await this.links.get(request.kind, request.id);
    if (options.onlyIfChanged && link && link.localVersion === prepared.localVersion) {
      return { ok: true, item: null, link: publicLink(link) };
    }
    const manifest = DriveManifest.safeParse(prepared.manifest);
    if (!manifest.success) return fail(400, "invalid");

    const mentions = request.kind === "artifact" ? await this.newMentions(request.id, link?.localVersion ?? null) : [];

    for (const [sha256, bytes] of prepared.blobs) {
      const uploaded = await this.client.upload(sha256, bytes);
      if (!uploaded.ok) return fail(uploaded.status, uploaded.error);
    }

    const written = link
      ? await this.client.request("POST", `/items/${link.itemId}/versions`, DriveItem, {
          baseVersion: link.version,
          manifest: manifest.data,
          ...(prepared.madeBy ? { madeBy: prepared.madeBy } : {}),
          ...(mentions.length > 0 ? { mentions } : {}),
        })
      : await this.client.request("POST", "/items", DriveItem, {
          title: prepared.title,
          parentId: request.parentId,
          manifest: manifest.data,
          ...(prepared.madeBy ? { madeBy: prepared.madeBy } : {}),
          ...(mentions.length > 0 ? { mentions } : {}),
        });
    if (!written.ok) return fail(written.status, written.error);

    const saved: StoredLink = {
      kind: request.kind,
      localId: request.id,
      itemId: written.data.id,
      version: written.data.currentVersion,
      savedAt: nowIso(),
      includeAttachments: request.includeAttachments,
      syncError: null,
      localVersion: prepared.localVersion,
    };
    await this.links.put(saved);
    await this.links.mapVersion(request.kind, request.id, prepared.localVersion, written.data.currentVersion);
    return { ok: true, item: written.data, link: publicLink(saved) };
  }

  private async documentMentions(id: string, version: number): Promise<string[]> {
    const stored = await this.artifacts.version(id, version);
    if (!stored) return [];
    const parsed = parseEditableContent(documentSpec, stored.content);
    return parsed.ok ? documentMentionIds(parsed.content) : [];
  }

  private async newMentions(id: string, savedLocalVersion: string | null): Promise<string[]> {
    const artifact = await this.artifacts.get(id);
    if (!artifact || artifact.kind !== "document") return [];
    const current = await this.documentMentions(id, artifact.latestVersion);
    const savedVersion = Number(savedLocalVersion);
    const before = new Set(
      savedLocalVersion !== null && Number.isInteger(savedVersion) && savedVersion > 0
        ? await this.documentMentions(id, savedVersion)
        : [],
    );
    return current.filter((person) => !before.has(person)).slice(0, maxDriveNewMentions);
  }

  private async artifact(id: string): Promise<Prepared | Failure> {
    const artifact = await this.artifacts.get(id);
    if (!artifact) return fail(404, "not_found");
    const version = await this.artifacts.version(id, artifact.latestVersion);
    if (!version) return fail(404, "not_found");
    const name = artifactFileName(artifact.title, artifact.kind, artifact.language);
    let content: DriveBlobRef;
    let bytes: Uint8Array;
    if (artifact.kind === "image") {
      const image = version.fileId ? await this.files.read(version.fileId) : null;
      if (!image) return fail(404, "not_found");
      bytes = new Uint8Array(image.bytes);
      content = blobRef(bytes, name, image.file.mime);
    } else {
      bytes = new TextEncoder().encode(version.content);
      const extension = name.split(".").pop() ?? "";
      content = blobRef(bytes, name, textMediaTypes[extension] ?? "text/plain");
    }
    const blobs = new Map([[content.sha256, bytes]]);
    const files: DriveArtifactFile[] = [];
    for (const fileId of editableFileIds(artifact.kind, version.content).slice(0, maxDriveArtifactFiles)) {
      const stored = await this.files.read(fileId);
      if (!stored || !isEditableFileMime(stored.file.mime)) continue;
      const fileBytes = new Uint8Array(stored.bytes);
      const blob = blobRef(fileBytes, stored.file.name, stored.file.mime);
      blobs.set(blob.sha256, fileBytes);
      files.push({ id: fileId, blob });
    }
    return {
      ok: true,
      title: titleOf(artifact.title, name),
      manifest: {
        kind: "artifact",
        artifactKind: artifact.kind,
        language: artifact.language,
        content,
        ...(files.length > 0 ? { files } : {}),
      },
      blobs,
      localVersion: String(artifact.latestVersion),
      ...(version.author ? { madeBy: version.author } : {}),
    };
  }

  private async file(id: string): Promise<Prepared | Failure> {
    const stored = await this.files.read(id);
    if (!stored) return fail(404, "not_found");
    const bytes = new Uint8Array(stored.bytes);
    const blob = blobRef(bytes, stored.file.name, stored.file.mime);
    return {
      ok: true,
      title: titleOf(stored.file.name, blob.name),
      manifest: { kind: "file", blob },
      blobs: new Map([[blob.sha256, bytes]]),
      localVersion: blob.sha256,
    };
  }

  private async conversation(id: string, includeAttachments: boolean): Promise<Prepared | Failure> {
    const conversation = await this.chats.getConversation(id);
    if (!conversation) return fail(404, "not_found");
    if (conversation.incognito || conversation.kind !== "chat") return fail(409, "not_saveable");
    const collected: { message: DriveMessage; files: Map<string, Uint8Array> }[] = [];
    for (const message of await this.chats.listMessages(id)) {
      if (message.status !== "done" || message.chosen === false) continue;
      const attachments: DriveBlobRef[] = [];
      const files = new Map<string, Uint8Array>();
      const seenInMessage = new Set<string>();
      const addAttachment = async (fileId: string, overrideName?: string): Promise<Failure | null> => {
        if (attachments.length >= maxConversationAttachments) return null;
        const stored = await this.files.read(fileId);
        if (!stored) return null;
        const bytes = new Uint8Array(stored.bytes);
        if (bytes.byteLength > maxDriveBlobBytes) return fail(413, "too_large");
        const ref = blobRef(bytes, overrideName ?? stored.file.name, stored.file.mime);
        if (seenInMessage.has(ref.sha256)) return null;
        seenInMessage.add(ref.sha256);
        files.set(ref.sha256, bytes);
        attachments.push(ref);
        return null;
      };
      if (includeAttachments) {
        for (const part of message.parts) {
          if (part.type === "attachment") {
            const failure = await addAttachment(part.fileId);
            if (failure) return failure;
          } else if (part.type === "artifact" && part.kind === "image") {
            const artifact = await this.artifacts.get(part.artifactId);
            const version =
              (await this.artifacts.version(part.artifactId, part.version)) ??
              (artifact ? await this.artifacts.version(part.artifactId, artifact.latestVersion) : null);
            if (!artifact || artifact.kind !== "image" || !version?.fileId) continue;
            const failure = await addAttachment(
              version.fileId,
              artifactFileName(artifact.title, "image", artifact.language),
            );
            if (failure) return failure;
          }
        }
      }
      const text = textOf(message.parts);
      if (!text && attachments.length === 0) continue;
      collected.push({
        message: {
          id: message.id,
          role: message.role,
          text,
          attachments,
          model: message.role === "assistant" ? (message.modelLabel?.slice(0, maxModelLabelLength) ?? null) : null,
          createdAt: message.createdAt,
        },
        files,
      });
    }
    const answered = collected.filter(
      (entry, index) => entry.message.role !== "user" || collected[index + 1]?.message.role === "assistant",
    );
    const messages = answered.map((entry) => entry.message);
    const blobs = new Map(answered.flatMap((entry) => [...entry.files]));
    const first = messages[0];
    if (!first) return fail(409, "not_saveable");
    const attachmentCount = messages.reduce((sum, message) => sum + message.attachments.length, 0);
    return {
      ok: true,
      title: titleOf(conversation.title, first.text.slice(0, 80) || first.attachments[0]?.name || conversation.id),
      manifest: { kind: "conversation", messages },
      blobs,
      localVersion: `${messages.length}:${messages.at(-1)?.id ?? ""}:${attachmentCount}:${includeAttachments ? "files" : "text"}`,
    };
  }
}
