import { z } from "zod";
import { DriveId, DriveItem } from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import type { PromptContributor } from "../../chat/chat-service.ts";
import type { ChatRepository, StoredMessage } from "../../chat/repository.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { parseToolInput, toolDefinition } from "../work/tool-schema.ts";
import type { DriveClient } from "./client.ts";
import {
  ScreensToolsClient,
  canvasTools,
  screensWriteLabel,
  screensWriteScope,
  loadCanvasFile,
  refreshProposals,
  leadingJson,
  resultParts,
  type CanvasFile,
} from "./screens-ai-tools.ts";
import { screensApprovalText, sessionOf } from "./screens-ai.ts";

export const openScreensFileTool = "open_screens_file";
export const openScreensDraftTool = "open_screens_draft";

const maxOpenFiles = 3;
const maxRawSummary = 8_000;
const maxGuide = 6_000;

const OpenInput = z.object({
  fileId: DriveId.describe("The id of a Screens file, or of one of its proposals."),
});

const DraftInput = z.object({
  fileId: DriveId.describe("The id of the Screens file to copy, or of one of its proposals."),
  folderId: DriveId.describe("The folder that keeps the copy."),
});

const FolderChildren = z.object({ items: z.array(DriveItem) });

const CreatedFile = z.object({ id: DriveId });

const draftIdPattern = /\(fileId ([A-Za-z0-9_-]{8,64})\)/;

const OpenedFile = z.object({
  title: z.string(),
  link: z.string().optional(),
  sections: z
    .array(z.object({ key: z.string(), name: z.string(), screens: z.array(z.unknown()).default([]) }))
    .default([]),
  parts: z.array(z.object({ name: z.string() })).default([]),
  openProposals: z.array(z.unknown()).default([]),
  pending: z.array(z.unknown()).default([]),
  canDraw: z.boolean().optional(),
});

const ProductGuide = z.object({ guide: z.string(), version: z.number().int().nonnegative() });

function guideOf(text: string): string {
  const raw = leadingJson(text);
  const value = raw && typeof raw === "object" && "result" in raw ? raw.result : raw;
  const parsed = ProductGuide.safeParse(value);
  if (!parsed.success || parsed.data.version === 0 || !parsed.data.guide.trim()) {
    return "Product guide: nobody taught anything about drawing this product yet.";
  }
  const guide = parsed.data.guide.trim();
  const cut = guide.length > maxGuide ? `${guide.slice(0, maxGuide)}\n[cut: screens_read_guide has the rest]` : guide;
  return `Product guide, what people taught about drawing this product; follow it:\n${cut}`;
}

export type ScreensChatDeps = {
  drive: () => DriveClient | null;
  approvals: ApprovalService;
  repository: Pick<ChatRepository, "listMessages">;
  isCanvasChat: (conversationId: string) => Promise<boolean>;
};

type Query = { session: string; model: string };

function openedId(part: StoredMessage["parts"][number]): string | null {
  if (part.type !== "tool" || part.status !== "done") return null;
  if (part.name === openScreensFileTool) {
    const parsed = OpenInput.safeParse(part.input);
    return parsed.success ? parsed.data.fileId : null;
  }
  if (part.name === openScreensDraftTool) {
    const parsed = DriveId.safeParse(draftIdPattern.exec(part.output ?? "")?.[1]);
    return parsed.success ? parsed.data : null;
  }
  return null;
}

function openedBefore(history: readonly StoredMessage[]): string[] {
  const ids: string[] = [];
  for (const message of history) {
    for (const part of message.parts) {
      const id = openedId(part);
      if (!id) continue;
      const at = ids.indexOf(id);
      if (at >= 0) ids.splice(at, 1);
      ids.push(id);
    }
  }
  return ids.slice(-maxOpenFiles);
}

async function openFile(client: DriveClient, id: string): Promise<CanvasFile | null> {
  const file = await loadCanvasFile(client, id);
  if (!file || file.fileId === id) return file;
  return loadCanvasFile(client, file.fileId);
}

function drawingRight(canDraw: boolean | undefined): string {
  if (canDraw === false) {
    return "This person can only read and comment on this file: drawing, opening proposals, approving and archiving here are refused.";
  }
  return canDraw === true ? "This person can draw in this file." : "";
}

function summaryOf(file: CanvasFile, text: string, guide = ""): string {
  const raw = leadingJson(text);
  const value = raw && typeof raw === "object" && "result" in raw ? raw.result : raw;
  const parsed = OpenedFile.safeParse(value);
  const scope = `The screens_ tools now work on this file and its proposals: pass fileId ${file.fileId}, or the id of one of its proposals.`;
  if (!parsed.success) {
    const cut = text.length > maxRawSummary ? `${text.slice(0, maxRawSummary)}\n[cut]` : text;
    return [`Opened the Screens file "${file.title}" (fileId ${file.fileId}).`, scope, cut, guide]
      .filter(Boolean)
      .join("\n");
  }
  const opened = parsed.data;
  const sections = opened.sections.map((section) => `${section.key}: ${section.name}, ${section.screens.length}`);
  return [
    `Opened the Screens file "${opened.title}" (fileId ${file.fileId})${opened.link ? `, ${opened.link}` : ""}.`,
    scope,
    `Sections in order (key: name, screens): ${sections.join("; ") || "none yet"}.`,
    `Shared parts: ${opened.parts.map((part) => part.name).join(", ") || "none"}.`,
    `Open proposals: ${opened.openProposals.length}. Comments waiting for an answer: ${opened.pending.length}.`,
    "screens_open with a section's key lists that section's screens.",
    drawingRight(opened.canDraw),
    guide,
  ]
    .filter(Boolean)
    .join("\n");
}

export function screensChatContributor(deps: ScreensChatDeps): PromptContributor {
  const remote = new ScreensToolsClient(deps.drive);
  return async (conversationId) => {
    const client = deps.drive();
    if (!client || (await deps.isCanvasChat(conversationId))) return { instructions: [], tools: [] };
    const history = await deps.repository.listMessages(conversationId);
    const model = [...history].reverse().find((message) => message.role === "assistant")?.modelLabel ?? "AI";
    const query: Query = { session: sessionOf(conversationId), model: model.slice(0, 120) };
    const files: CanvasFile[] = [];
    const keep = (file: CanvasFile): CanvasFile => {
      const known = files.find((entry) => entry.fileId === file.fileId);
      if (known) return known;
      files.push(file);
      return file;
    };
    for (const file of await Promise.all(openedBefore(history).map((id) => openFile(client, id)))) {
      if (file) keep(file);
    }
    const listed = await remote.tools(query);
    const readOnly = listed.length > 0 && listed.every((tool) => tool.annotations?.readOnlyHint === true);
    const drawing = canvasTools({
      client: remote,
      approvals: deps.approvals,
      files,
      remote: listed,
      session: query.session,
      model: query.model,
      refreshProposals: async () => {
        await Promise.all(files.map((file) => refreshProposals(client, file)));
      },
      approvalText: screensApprovalText,
    });
    const opening: ToolHandler = {
      definition: toolDefinition(
        openScreensFileTool,
        readOnly
          ? "Open a Screens file of the company Drive, an old product canvas of screens that is now read only, by its id or the id of one of its proposals. Returns its sections, shared parts, open proposals and product guide, and adds the screens_ tools that read that file and its proposals. Nothing can be drawn or commented in it: draw new screens in a design."
          : "Open a Screens file of the company Drive, a product's canvas of screens, by its id or the id of one of its proposals. Returns its sections, shared parts, open proposals and product guide, and adds the screens_ tools that read and draw on that file and its proposals.",
        OpenInput,
      ),
      run: async (input) => {
        const parsed = parseToolInput(OpenInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        if (drawing.length === 0) {
          return { output: "The Drive cannot be reached right now. Try again in a moment.", isError: true };
        }
        const found = await openFile(client, parsed.data.fileId);
        if (!found) {
          return { output: "That Screens file does not exist, or this person cannot open it.", isError: true };
        }
        const file = keep(found);
        const [opened, taught] = await Promise.all([
          remote.call("screens_open", { fileId: file.fileId }, query),
          remote.call("screens_read_guide", { fileId: file.fileId }, query),
        ]);
        const text = "error" in opened ? "" : resultParts(opened).output;
        const guide = "error" in taught ? "" : resultParts(taught).output;
        return { output: summaryOf(file, text, guideOf(guide)), isError: false, addTools: drawing };
      },
    };
    const drafting: ToolHandler = {
      definition: toolDefinition(
        openScreensDraftTool,
        "Open the copy of a Screens file kept in a folder: the Screens file with the same title inside folderId. When the folder has none yet, creates it with the head, sections and shared parts of the original, without its screens. Returns what open_screens_file returns, and adds the screens_ tools for the copy.",
        DraftInput,
      ),
      run: async (input, context) => {
        const parsed = parseToolInput(DraftInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        if (drawing.length === 0) {
          return { output: "The Drive cannot be reached right now. Try again in a moment.", isError: true };
        }
        const source = await openFile(client, parsed.data.fileId);
        if (!source) {
          return { output: "That Screens file does not exist, or this person cannot open it.", isError: true };
        }
        const { folderId } = parsed.data;
        const [folder, children] = await Promise.all([
          client.request("GET", `/items/${folderId}`, DriveItem),
          client.request("GET", `/folders/${folderId}/children`, FolderChildren),
        ]);
        if (!folder.ok || !children.ok || folder.data.kind !== "folder") {
          return { output: "That folder does not exist, or this person cannot open it.", isError: true };
        }
        const kept = children.data.items.find((item) => item.kind === "screens" && item.title === source.title);
        let draftId = kept?.id;
        if (!draftId) {
          const decision = await deps.approvals.request(
            {
              conversationId: context.conversationId,
              messageId: null,
              kind: "tool",
              title: `screens_create_file in ${folder.data.title}`,
              message: {
                key: "drive.screensAi.approval.screens_create_file",
                params: { file: folder.data.title, target: source.title },
              },
              detail: source.title,
              source: folder.data.title,
              scopeKey: screensWriteScope,
              label: screensWriteLabel,
            },
            context.signal,
          );
          if (decision === "deny") return { output: "The person did not allow this change.", isError: true };
          const made = await remote.call(
            "screens_create_file",
            { title: source.title, parentId: folderId, copyFrom: source.fileId },
            query,
          );
          const created =
            "error" in made || made.isError ? null : CreatedFile.safeParse(leadingJson(resultParts(made).output));
          if (!created?.success) {
            return { output: "The copy could not be created in that folder.", isError: true };
          }
          draftId = created.data.id;
        }
        const found = await openFile(client, draftId);
        if (!found) return { output: "The copy could not be opened.", isError: true };
        const draft = keep(found);
        const opened = await remote.call("screens_open", { fileId: draft.fileId }, query);
        const text = "error" in opened ? "" : resultParts(opened).output;
        const origin = kept
          ? `Found the copy of "${source.title}" in the folder "${folder.data.title}".`
          : `Created the copy of "${source.title}" in the folder "${folder.data.title}", with its head, sections and shared parts.`;
        return { output: [origin, summaryOf(draft, text)].join("\n"), isError: false, addTools: drawing };
      },
    };
    const openers = readOnly ? [opening] : [opening, drafting];
    if (files.length === 0) {
      return {
        instructions: [],
        tools: [...openers, ...drawing.map((tool) => ({ ...tool, deferred: true }))],
      };
    }
    const named = files.map((file) => `"${file.title}" (fileId ${file.fileId})`).join(", ");
    const use = readOnly
      ? "The screens_ tools read them and their proposals; they are read only, so new screens go in a design."
      : "The screens_ tools work on them and their proposals.";
    return {
      instructions: [`Screens files open in this chat: ${named}. ${use}`],
      tools: [...openers, ...drawing],
    };
  };
}
