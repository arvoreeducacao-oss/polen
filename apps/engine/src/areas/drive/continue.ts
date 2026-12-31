import { DriveItem, DriveVersion, type DriveBlobRef, type DriveMessage, type MessagePart } from "@polen/shared";
import type { ChatRepository } from "../../chat/repository.ts";
import type { FileService } from "../../files/service.ts";
import type { DriveClient, DriveFailureCode } from "./client.ts";

export type ContinueErrorCode = DriveFailureCode | "not_continuable" | "too_large";

export type ContinueResult =
  { ok: true; conversationId: string } | { ok: false; status: number; error: ContinueErrorCode };

const maxCopiedBytes = 100 * 1024 * 1024;

function attachmentsOf(messages: DriveMessage[]): DriveBlobRef[] {
  const unique = new Map<string, DriveBlobRef>();
  for (const message of messages) {
    for (const ref of message.attachments) if (!unique.has(ref.sha256)) unique.set(ref.sha256, ref);
  }
  return [...unique.values()];
}

export class DriveImporter {
  private readonly client: DriveClient;
  private readonly chats: ChatRepository;
  private readonly files: FileService;
  private readonly copiedFromDrive: (fileId: string) => Promise<void>;

  constructor(deps: {
    client: DriveClient;
    chats: ChatRepository;
    files: FileService;
    copiedFromDrive?: (fileId: string) => Promise<void>;
  }) {
    this.client = deps.client;
    this.chats = deps.chats;
    this.files = deps.files;
    this.copiedFromDrive = deps.copiedFromDrive ?? (async () => undefined);
  }

  async continueConversation(itemId: string): Promise<ContinueResult> {
    const item = await this.client.request("GET", `/items/${itemId}`, DriveItem);
    if (!item.ok) return item;
    if (item.data.kind !== "conversation" || item.data.currentVersion < 1) {
      return { ok: false, status: 409, error: "not_continuable" };
    }
    const version = await this.client.request(
      "GET",
      `/items/${itemId}/versions/${item.data.currentVersion}`,
      DriveVersion,
    );
    if (!version.ok) return version;
    const manifest = version.data.manifest;
    if (manifest.kind !== "conversation") return { ok: false, status: 409, error: "not_continuable" };

    const refs = attachmentsOf(manifest.messages);
    if (refs.reduce((total, ref) => total + ref.size, 0) > maxCopiedBytes) {
      return { ok: false, status: 413, error: "too_large" };
    }
    const bytesBySha = new Map<string, Uint8Array>();
    for (const ref of refs) {
      const downloaded = await this.client.download(itemId, ref.sha256);
      if (!downloaded.ok) return downloaded;
      bytesBySha.set(ref.sha256, downloaded.data);
    }

    const conversation = await this.chats.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    await this.chats.updateConversation(conversation.id, { title: item.data.title });
    const copied = new Map<string, MessagePart>();
    for (const [seq, message] of manifest.messages.entries()) {
      const parts: MessagePart[] = [];
      for (const ref of message.attachments) {
        const bytes = bytesBySha.get(ref.sha256);
        if (!bytes) continue;
        let part = copied.get(ref.sha256);
        if (!part) {
          const file = await this.files.save({
            name: ref.name,
            mime: ref.mediaType,
            bytes,
            conversationId: conversation.id,
          });
          await this.copiedFromDrive(file.id);
          part = { type: "attachment", fileId: file.id, name: file.name, mime: file.mime, size: file.size };
          copied.set(ref.sha256, part);
        }
        parts.push(part);
      }
      if (message.text) parts.push({ type: "text", text: message.text });
      await this.chats.insertMessage({
        conversationId: conversation.id,
        seq,
        role: message.role,
        parts,
        status: "done",
        model: null,
        modelLabel: message.model,
        connectionLabel: null,
        compareGroup: null,
      });
    }
    return { ok: true, conversationId: conversation.id };
  }
}
