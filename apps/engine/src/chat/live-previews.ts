import type { ArtifactPreview, ArtifactPreviewResult, MessagePart } from "@polen/shared";
import { parsePartialJson } from "./partial-json.ts";
import { callToolName } from "./tool-gateway.ts";
import type { StreamHub } from "./stream-hub.ts";

export type ToolPreviewContext = { conversationId: string; signal: AbortSignal };

export type ToolPreviewer = (partialInput: unknown) => Promise<ArtifactPreview | null>;

export type PreviewableTool = {
  definition: { name: string };
  preview?: (context: ToolPreviewContext) => ToolPreviewer;
};

type LiveCall = {
  id: string;
  previewer: ToolPreviewer | null;
  throughGateway: boolean;
  buffer: string;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  pending: boolean;
  closed: boolean;
  lastRunAt: number;
  last: ArtifactPreview | null;
  lastContent: string | null;
};

export const previewIntervalMs = 120;

export class LivePreviews {
  private readonly calls = new Map<string, LiveCall>();
  private readonly conversationId: string;
  private readonly messageId: string;
  private readonly hub: StreamHub;
  private readonly tools: readonly PreviewableTool[];
  private readonly signal: AbortSignal;
  private readonly started: (id: string, name: string) => void;
  private readonly intervalMs: number;

  constructor(options: {
    conversationId: string;
    messageId: string;
    hub: StreamHub;
    tools: readonly PreviewableTool[];
    signal: AbortSignal;
    started?: (id: string, name: string) => void;
    intervalMs?: number;
  }) {
    this.conversationId = options.conversationId;
    this.messageId = options.messageId;
    this.hub = options.hub;
    this.tools = options.tools;
    this.signal = options.signal;
    this.started = options.started ?? (() => undefined);
    this.intervalMs = options.intervalMs ?? previewIntervalMs;
  }

  input(id: string, name: string, delta: string): void {
    let call = this.calls.get(id);
    if (!call) {
      const throughGateway = name === callToolName;
      call = {
        id,
        previewer: throughGateway ? null : this.previewerFor(id, name),
        throughGateway,
        buffer: "",
        timer: null,
        running: false,
        pending: false,
        closed: false,
        lastRunAt: 0,
        last: null,
        lastContent: null,
      };
      this.calls.set(id, call);
    }
    if ((!call.previewer && !call.throughGateway) || call.closed) return;
    call.buffer += delta;
    this.schedule(call);
  }

  private previewerFor(id: string, name: string): ToolPreviewer | null {
    const tool = this.tools.find((candidate) => candidate.definition.name === name);
    if (!tool?.preview) return null;
    this.started(id, name);
    return tool.preview({ conversationId: this.conversationId, signal: this.signal });
  }

  private partialInput(call: LiveCall): unknown {
    const parsed = parsePartialJson(call.buffer);
    if (!call.throughGateway) return parsed;
    if (!isRecord(parsed) || typeof parsed.name !== "string" || !("arguments" in parsed)) return undefined;
    if (!call.previewer) {
      call.previewer = this.previewerFor(call.id, parsed.name);
      if (!call.previewer) call.throughGateway = false;
    }
    return parsed.arguments;
  }

  settle(id: string, parts: readonly MessagePart[]): void {
    const call = this.calls.get(id);
    if (!call) return;
    this.close(call, resultOf(call, parts));
  }

  settleByParts(parts: readonly MessagePart[]): void {
    for (const part of parts) {
      if (part.type !== "artifact") continue;
      const open = [...this.calls.values()].find(
        (call) =>
          !call.closed &&
          call.last !== null &&
          (call.last.artifactId === part.artifactId || (call.last.artifactId === null && call.last.kind === part.kind)),
      );
      if (open) this.close(open, { artifactId: part.artifactId, version: part.version });
    }
  }

  dispose(): void {
    for (const call of this.calls.values()) if (!call.closed) this.close(call, null);
  }

  private close(call: LiveCall, result: ArtifactPreviewResult | null): void {
    call.closed = true;
    if (call.timer) clearTimeout(call.timer);
    call.timer = null;
    this.calls.delete(call.id);
    if (!call.last) return;
    this.hub.publish(this.conversationId, {
      type: "artifact_preview",
      messageId: this.messageId,
      toolCallId: call.id,
      preview: null,
      result,
    });
  }

  private schedule(call: LiveCall): void {
    if (call.timer || call.running) {
      call.pending = true;
      return;
    }
    const wait = Math.max(0, call.lastRunAt + this.intervalMs - Date.now());
    call.timer = setTimeout(() => void this.run(call), wait);
  }

  private async run(call: LiveCall): Promise<void> {
    call.timer = null;
    call.pending = false;
    call.running = true;
    call.lastRunAt = Date.now();
    try {
      const input = this.partialInput(call);
      const preview = call.previewer && input !== undefined ? await call.previewer(input) : null;
      if (!preview || call.closed) return;
      const signature = JSON.stringify(preview);
      if (signature === call.lastContent) return;
      call.last = preview;
      call.lastContent = signature;
      this.hub.publish(this.conversationId, {
        type: "artifact_preview",
        messageId: this.messageId,
        toolCallId: call.id,
        preview,
        result: null,
      });
    } catch {
      return;
    } finally {
      call.running = false;
      if (call.pending && !call.closed) this.schedule(call);
    }
  }
}

function resultOf(call: LiveCall, parts: readonly MessagePart[]): ArtifactPreviewResult | null {
  const artifact = parts.find(
    (part): part is Extract<MessagePart, { type: "artifact" }> =>
      part.type === "artifact" && (call.last?.artifactId === null || call.last?.artifactId === part.artifactId),
  );
  return artifact ? { artifactId: artifact.artifactId, version: artifact.version } : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
