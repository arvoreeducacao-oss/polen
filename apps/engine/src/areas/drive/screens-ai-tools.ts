import { z } from "zod";
import { DriveId, attachedImageNote, toolImage, toolImageNote, type ScreensPart, type ToolImage } from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { ProviderTool } from "../../providers/types.ts";
import type { DriveClient } from "./client.ts";

export const screensToolsPath = "/screens-tools/mcp";
export const screensWriteScope = "drive-screens:write";
export const screensWriteLabel = "screens_*";

const excludedTools = new Set(["screens_create_file", "screens_pending_mentions"]);
const idFields = ["fileId", "itemId", "proposalId"] as const;
const listLifetimeMs = 10 * 60 * 1000;
const screensToolTimeoutMs = 60_000;

const RemoteTool = z.object({
  name: z.string().regex(/^screens_[a-z_]{1,60}$/),
  description: z.string().max(4_000).default(""),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z.object({ readOnlyHint: z.boolean().optional() }).passthrough().optional(),
});
export type RemoteTool = z.infer<typeof RemoteTool>;

const RpcAnswer = z.object({
  result: z.unknown().optional(),
  error: z.object({ message: z.string() }).optional(),
});

const ToolList = z.object({ tools: z.array(z.unknown()) });

const CallResult = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()).default([]),
  isError: z.boolean().optional(),
});
export type ScreensCallResult = z.infer<typeof CallResult>;

const Created = z.object({ id: DriveId, key: z.string().optional() });

const Proposals = z.object({
  proposals: z.array(z.object({ id: DriveId, key: z.string(), title: z.string().optional() }).passthrough()),
});

export const DrawnScreen = z.object({ screen: z.string().min(1).max(120), version: z.number().int().positive() });

export type CanvasFile = {
  fileId: string;
  title: string;
  proposals: Map<string, string>;
  proposalTitles?: Map<string, string>;
};

function screensPartOf(
  file: CanvasFile,
  itemId: string,
  name: string,
  args: Record<string, unknown>,
  output: string,
): ScreensPart {
  const drawn = name === "screens_write_screen" ? DrawnScreen.safeParse(leadingJson(output)) : null;
  const asked = typeof args.screen === "string" ? args.screen : null;
  return {
    type: "screens",
    itemId,
    proposal: file.proposals.get(itemId) ?? null,
    title: file.proposalTitles?.get(itemId) ?? file.title,
    file: file.title,
    screen: drawn?.success ? drawn.data.screen : asked,
    version: drawn?.success ? drawn.data.version : null,
  };
}

export class ScreensToolsClient {
  private readonly drive: () => DriveClient | null;
  private listed: { at: number; tools: RemoteTool[] } | null = null;

  constructor(drive: () => DriveClient | null) {
    this.drive = drive;
  }

  private async rpc(method: string, params: unknown, query: { session: string; model: string }) {
    const client = this.drive();
    if (!client) return { ok: false as const, error: "no_drive" };
    const search = new URLSearchParams(query).toString();
    const sent = await client.request(
      "POST",
      `${screensToolsPath}?${search}`,
      RpcAnswer,
      { jsonrpc: "2.0", id: 1, method, params },
      { timeoutMs: screensToolTimeoutMs },
    );
    if (!sent.ok) return { ok: false as const, error: sent.error };
    if (sent.data.error) return { ok: false as const, error: "invalid" };
    return { ok: true as const, result: sent.data.result };
  }

  async tools(query: { session: string; model: string }): Promise<RemoteTool[]> {
    if (this.listed && Date.now() - this.listed.at < listLifetimeMs) return this.listed.tools;
    const answer = await this.rpc("tools/list", {}, query);
    if (!answer.ok) return [];
    const parsed = ToolList.safeParse(answer.result);
    if (!parsed.success) return [];
    const tools = parsed.data.tools.flatMap((tool) => {
      const one = RemoteTool.safeParse(tool);
      return one.success && !excludedTools.has(one.data.name) ? [one.data] : [];
    });
    if (tools.length > 0) this.listed = { at: Date.now(), tools };
    return tools;
  }

  async call(
    name: string,
    args: Record<string, unknown>,
    query: { session: string; model: string },
  ): Promise<ScreensCallResult | { error: string }> {
    const answer = await this.rpc("tools/call", { name, arguments: args }, query);
    if (!answer.ok) return { error: answer.error };
    const parsed = CallResult.safeParse(answer.result);
    return parsed.success ? parsed.data : { error: "invalid" };
  }
}

export function canvasToolDefinition(tool: RemoteTool): ProviderTool {
  const { $schema: _schema, type: _type, properties, required, ...rest } = tool.inputSchema;
  const fields = z.record(z.string(), z.unknown()).safeParse(properties);
  const kept = fields.success
    ? Object.fromEntries(Object.entries(fields.data).filter(([name]) => name !== "approvalId"))
    : {};
  const needed = Array.isArray(required) ? required.filter((name) => name !== "approvalId") : [];
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: { ...rest, properties: kept, ...(needed.length ? { required: needed } : {}) },
  };
}

export function targetsOf(input: Record<string, unknown>): string[] {
  return idFields.flatMap((field) => (typeof input[field] === "string" ? [input[field]] : []));
}

function clip(text: string, length: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

export function approvalTarget(name: string, input: Record<string, unknown>): string {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  if (name === "screens_write_screen") return clip(text(input.name) || text(input.screen), 120);
  if (name === "screens_write_part") return clip(text(input.name), 120);
  if (name === "screens_link") return clip(`${text(input.from)} → ${text(input.to)}`, 120);
  if (name === "screens_comment") return clip(text(input.body), 200);
  if (name === "screens_approve" || name === "screens_archive_screen") return clip(text(input.screen), 120);
  if (name === "screens_create_proposal") return clip(text(input.title), 120);
  if (name === "screens_write_guide") return clip(text(input.change), 200);
  if (name === "screens_create_board" || name === "screens_write_board") {
    return clip(text(input.title) || text(input.name) || text(input.page), 120);
  }
  return "";
}

function approvalDetail(name: string, input: Record<string, unknown>): string {
  if (name === "screens_write_screen" && typeof input.html === "string") return clip(input.html, 400);
  if (name === "screens_write_screen" && Array.isArray(input.edits)) return `${input.edits.length} edits`;
  if (name === "screens_write_part" && typeof input.html === "string") return clip(input.html, 400);
  if (name === "screens_comment" && typeof input.body === "string") return clip(input.body, 400);
  return approvalTarget(name, input);
}

const resultBreak = "\n\n";

export function resultParts(result: ScreensCallResult): { output: string; images: ToolImage[] } {
  const images: ToolImage[] = [];
  const pieces = result.content.map((part) => {
    if (part.type === "text") return part.text ?? "";
    if (part.type !== "image") return `[${part.type} not shown]`;
    const shown = toolImage(typeof part.data === "string" ? part.data : "");
    if (typeof shown === "string") return toolImageNote(shown);
    images.push(shown);
    return attachedImageNote;
  });
  return { output: pieces.filter(Boolean).join(resultBreak).trim(), images };
}

export function leadingJson(output: string): unknown {
  return safeJson(output.split(resultBreak)[0] ?? "");
}

export type CanvasToolsInput = {
  client: ScreensToolsClient;
  approvals: ApprovalService;
  files: CanvasFile[];
  remote: RemoteTool[];
  session: string;
  model: string;
  refreshProposals: () => Promise<void>;
  approvalText: (
    name: string,
    input: Record<string, unknown>,
    file: CanvasFile,
  ) => { key: string; params: Record<string, string> };
};

function ownerOf(files: readonly CanvasFile[], id: string): CanvasFile | undefined {
  return files.find((file) => file.fileId === id || file.proposals.has(id));
}

function scopeText(files: readonly CanvasFile[]): string {
  if (files.length === 0) return "No Screens file is open in this chat yet. Open one first.";
  const named = files.map((file) => `"${file.title}" (${file.fileId})`).join(", ");
  return files.length === 1
    ? `This canvas only works on the Screens file ${named} and its proposals. Pass that id, or the id of one of its proposals.`
    : `These tools only work on the Screens files open in this chat, ${named}, and their proposals. Pass one of those ids, or the id of one of their proposals.`;
}

export function canvasTools(input: CanvasToolsInput): ToolHandler[] {
  const { client, approvals, files, remote, session, model } = input;
  const allowed = async (ids: string[]): Promise<boolean> => {
    const known = (id: string) => ownerOf(files, id) !== undefined;
    if (ids.every(known)) return true;
    await input.refreshProposals();
    return ids.every(known);
  };
  return remote.map((tool) => ({
    definition: canvasToolDefinition(tool),
    run: async (raw, context) => {
      const parsed = z.record(z.string(), z.unknown()).safeParse(raw);
      if (!parsed.success) return { output: "Pass the tool's fields as an object.", isError: true };
      const args = Object.fromEntries(Object.entries(parsed.data).filter(([name]) => name !== "approvalId"));
      const ids = targetsOf(args);
      const file = ids[0] !== undefined && (await allowed(ids)) ? ownerOf(files, ids[0]) : undefined;
      if (!file) return { output: scopeText(files), isError: true };
      if (tool.annotations?.readOnlyHint !== true) {
        const message = input.approvalText(tool.name, args, file);
        const decision = await approvals.request(
          {
            conversationId: context.conversationId,
            messageId: null,
            kind: "tool",
            title: `${tool.name} on ${file.title}`,
            message,
            detail: approvalDetail(tool.name, args),
            source: file.title,
            scopeKey: screensWriteScope,
            label: screensWriteLabel,
          },
          context.signal,
        );
        if (decision === "deny") return { output: "The person did not allow this change.", isError: true };
      }
      const result = await client.call(tool.name, args, { session, model });
      if ("error" in result) {
        return {
          output:
            result.error === "ai_reading_off"
              ? "The company turned off AI access to the Drive."
              : "The Drive could not be reached. Try again in a moment.",
          isError: true,
        };
      }
      const { output, images } = resultParts(result);
      let shown = ids[0] ?? file.fileId;
      if (tool.name === "screens_create_proposal" && !result.isError) {
        const created = Created.safeParse(leadingJson(output));
        if (created.success) {
          file.proposals.set(created.data.id, created.data.key ?? created.data.id);
          if (typeof args.title === "string") {
            file.proposalTitles = new Map(file.proposalTitles).set(created.data.id, args.title);
          }
          shown = created.data.id;
        }
      }
      const opensBeside = tool.annotations?.readOnlyHint !== true && !result.isError && file.proposals.has(shown);
      return {
        output: output || "Done.",
        isError: result.isError === true,
        ...(images.length > 0 ? { images } : {}),
        ...(opensBeside ? { parts: [screensPartOf(file, shown, tool.name, args, output)] } : {}),
      };
    },
  }));
}

export function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function loadCanvasFile(drive: DriveClient, fileId: string): Promise<CanvasFile | null> {
  const File = z.object({ item: z.object({ id: DriveId, title: z.string() }), fileId: DriveId });
  const opened = await drive.request("GET", `/screens-files/${fileId}`, File);
  if (!opened.ok) return null;
  const file: CanvasFile = { fileId: opened.data.fileId, title: opened.data.item.title, proposals: new Map() };
  await refreshProposals(drive, file);
  return file;
}

export async function refreshProposals(drive: DriveClient, file: CanvasFile): Promise<void> {
  const listed = await drive.request("GET", `/screens-files/${file.fileId}/proposals`, Proposals);
  if (!listed.ok) return;
  const titles = new Map(file.proposalTitles);
  for (const proposal of listed.data.proposals) {
    file.proposals.set(proposal.id, proposal.key);
    if (proposal.title) titles.set(proposal.id, proposal.title);
  }
  file.proposalTitles = titles;
}
