import type { MessagePart } from "@polen/shared";
import { parsePartialJson } from "./partial-json.ts";
import { callToolName } from "./tool-gateway.ts";

export type ToolDrafter = (partialInput: unknown, callId: string) => MessagePart | null;

export type DraftableTool = { definition: { name: string }; draft?: ToolDrafter };

export type DraftTarget = {
  place: (key: string, part: MessagePart) => void;
  settle: (key: string, part: MessagePart | null) => void;
};

type DraftCall = {
  id: string;
  drafter: ToolDrafter | null;
  throughGateway: boolean;
  buffer: string;
  timer: ReturnType<typeof setTimeout> | null;
  lastRunAt: number;
  signature: string | null;
  kind: string | null;
};

export const draftIntervalMs = 200;

export function draftKind(part: MessagePart): string {
  return part.type;
}

export function droppedDraft(part: MessagePart): MessagePart | null {
  if (part.type === "live_view" || part.type === "widget") return { ...part, status: "dropped" };
  return null;
}

export function withoutDrafts(parts: MessagePart[]): MessagePart[] {
  return parts.filter((part) => !((part.type === "live_view" || part.type === "widget") && part.status !== "ready"));
}

export class LiveDrafts {
  private readonly calls = new Map<string, DraftCall>();
  private readonly tools: readonly DraftableTool[];
  private readonly target: DraftTarget;
  private readonly intervalMs: number;

  constructor(options: { tools: readonly DraftableTool[]; target: DraftTarget; intervalMs?: number }) {
    this.tools = options.tools;
    this.target = options.target;
    this.intervalMs = options.intervalMs ?? draftIntervalMs;
  }

  input(id: string, name: string, delta: string): void {
    let call = this.calls.get(id);
    if (!call) {
      const throughGateway = name === callToolName;
      call = {
        id,
        drafter: throughGateway ? null : this.drafterFor(name),
        throughGateway,
        buffer: "",
        timer: null,
        lastRunAt: 0,
        signature: null,
        kind: null,
      };
      this.calls.set(id, call);
    }
    if (!call.drafter && !call.throughGateway) return;
    call.buffer += delta;
    this.schedule(call);
  }

  settle(id: string, parts: readonly MessagePart[]): MessagePart[] {
    const call = this.calls.get(id);
    if (!call) return [...parts];
    this.calls.delete(id);
    if (call.timer) clearTimeout(call.timer);
    if (!call.kind) return [...parts];
    const index = parts.findIndex((part) => draftKind(part) === call.kind);
    const final = index >= 0 ? (parts[index] ?? null) : null;
    this.target.settle(id, final);
    return parts.filter((_, at) => at !== index);
  }

  settleByParts(parts: readonly MessagePart[]): MessagePart[] {
    const rest: MessagePart[] = [];
    for (const part of parts) {
      const open = [...this.calls.values()].find((call) => call.kind === draftKind(part));
      if (!open) {
        rest.push(part);
        continue;
      }
      this.calls.delete(open.id);
      if (open.timer) clearTimeout(open.timer);
      this.target.settle(open.id, part);
    }
    return rest;
  }

  dispose(): void {
    this.dropOpen();
  }

  private dropOpen(): void {
    for (const call of [...this.calls.values()]) {
      this.calls.delete(call.id);
      if (call.timer) clearTimeout(call.timer);
      if (call.kind) this.target.settle(call.id, null);
    }
  }

  private drafterFor(name: string): ToolDrafter | null {
    return this.tools.find((tool) => tool.definition.name === name)?.draft ?? null;
  }

  private partialInput(call: DraftCall): unknown {
    const parsed = parsePartialJson(call.buffer);
    if (!call.throughGateway) return parsed;
    if (!isRecord(parsed) || typeof parsed.name !== "string" || !("arguments" in parsed)) return undefined;
    if (!call.drafter) {
      call.drafter = this.drafterFor(parsed.name);
      if (!call.drafter) call.throughGateway = false;
    }
    return parsed.arguments;
  }

  private drafted(call: DraftCall): MessagePart | null {
    try {
      const input = this.partialInput(call);
      return call.drafter && input !== undefined ? call.drafter(input, call.id) : null;
    } catch {
      return null;
    }
  }

  private schedule(call: DraftCall): void {
    if (call.timer) return;
    const wait = Math.max(0, call.lastRunAt + this.intervalMs - Date.now());
    call.timer = setTimeout(() => this.run(call), wait);
  }

  private run(call: DraftCall): void {
    call.timer = null;
    call.lastRunAt = Date.now();
    if (this.calls.get(call.id) !== call) return;
    const part = this.drafted(call);
    if (!part) return;
    const signature = JSON.stringify(part);
    if (signature === call.signature) return;
    call.signature = signature;
    call.kind = draftKind(part);
    this.target.place(call.id, part);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
