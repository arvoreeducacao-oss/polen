import { z } from "zod";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { noBranchOfItsOwn, protectedPath } from "../agent-tools.ts";
import type { ApprovalTopic, CodeGate } from "../gate.ts";
import type { GateRequest } from "../policy.ts";
import type { CodeSessionRow } from "../schema.ts";
import { OutsideWorkspaceError, relativeInside } from "../workspace.ts";
import { commandChangesFiles, worktreePending } from "../worktree.ts";
import { brand } from "@polen/shared/brand";
import { isBridgeTool } from "@polen/shared";

export const permissionToolName = "approve";

const PermissionInput = z.object({
  tool_name: z.string().min(1),
  input: z.record(z.string(), z.unknown()).default({}),
  tool_use_id: z.string().optional(),
});

export type PermissionVerdict = { allow: true } | { allow: false; message: string };

export const deniedMessage = `The person denied this in ${brand.name}. Do not try the same thing another way; ask them what they want instead.`;

export const movedMessage = `${brand.name} is moving this conversation to its own copy of the repository before the first change. Stop here; ${brand.name} continues the task there.`;

const writeTools = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const readTools = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead"]);

function text(input: Record<string, unknown>, ...names: string[]): string | null {
  for (const name of names) {
    const value = input[name];
    if (typeof value === "string" && value) return value;
  }
  return null;
}

function folderName(session: CodeSessionRow): string {
  return session.folderPath.split(/[\\/]/).pop() || session.folderPath;
}

export async function judgePermission(input: {
  session: CodeSessionRow;
  gate: CodeGate;
  toolName: string;
  toolInput: Record<string, unknown>;
  signal: AbortSignal;
}): Promise<PermissionVerdict> {
  const { session, toolName, toolInput } = input;
  const where = folderName(session);
  const ask = async (request: GateRequest, topic: ApprovalTopic, detail: string, note: string | null) => {
    const result = await input.gate.authorize({
      conversationId: session.conversationId,
      permissionMode: session.permissionMode,
      request,
      topic,
      detail,
      source: note ? `${where} · ${note}` : where,
      signal: input.signal,
    });
    if (result.allowed) return { allow: true } as const;
    return { allow: false, message: result.refusal ?? deniedMessage } as const;
  };

  if (isBridgeTool(toolName)) return { allow: true };

  if (toolName === "Bash") {
    const command = text(toolInput, "command") ?? "";
    if (!command) return { allow: false, message: "The command is empty." };
    return ask({ type: "command", command }, "command", command, text(toolInput, "description"));
  }

  if (writeTools.has(toolName)) {
    const path = text(toolInput, "file_path", "notebook_path", "path");
    if (!path) return { allow: false, message: "The file path is missing." };
    try {
      const { relative } = await relativeInside(session.workPath, path);
      if (protectedPath(relative)) return { allow: false, message: "Files inside .git cannot be changed." };
      return ask({ type: "write", path: relative }, "file_write", relative, null);
    } catch (error) {
      if (error instanceof OutsideWorkspaceError) {
        return { allow: false, message: "That file is outside the session folder. Work only inside it." };
      }
      throw error;
    }
  }

  if (toolName === "WebFetch") {
    const url = text(toolInput, "url") ?? "";
    const target = URL.canParse(url) ? new URL(url).host : null;
    if (!target) return { allow: false, message: "The address is not valid." };
    return ask({ type: "network", target }, "network", url, text(toolInput, "prompt"));
  }

  if (toolName === "WebSearch") {
    const query = text(toolInput, "query") ?? "";
    return ask({ type: "network", target: "web search" }, "web_search", query, null);
  }

  if (readTools.has(toolName)) {
    const path = text(toolInput, "file_path", "path", "notebook_path") ?? ".";
    try {
      await relativeInside(session.workPath, path);
      return { allow: true };
    } catch {
      return { allow: false, message: "That path is outside the session folder. Work only inside it." };
    }
  }

  return { allow: true };
}

function wouldChangeFiles(toolName: string, toolInput: Record<string, unknown>): boolean {
  if (writeTools.has(toolName)) return true;
  return toolName === "Bash" && commandChangesFiles(text(toolInput, "command") ?? "");
}

export function permissionTool(deps: {
  session: (conversationId: string) => Promise<CodeSessionRow | null>;
  gate: CodeGate;
  prepareChange?: (conversationId: string) => Promise<CodeSessionRow | null>;
}): ToolHandler {
  return {
    definition: {
      name: permissionToolName,
      description: `Used by ${brand.name} to ask the person before a tool runs. Never call it yourself.`,
      inputSchema: {
        properties: {
          tool_name: { type: "string" },
          input: { type: "object" },
          tool_use_id: { type: "string" },
        },
        required: ["tool_name", "input"],
      },
    },
    run: async (raw, context) => {
      const parsed = PermissionInput.safeParse(raw);
      let session = await deps.session(context.conversationId);
      const reply = (verdict: PermissionVerdict, toolInput: Record<string, unknown>) => ({
        output: JSON.stringify(
          verdict.allow
            ? { behavior: "allow", updatedInput: toolInput }
            : { behavior: "deny", message: verdict.message },
        ),
        isError: false,
      });
      if (!parsed.success || !session)
        return reply({ allow: false, message: `${brand.name} could not read this request.` }, {});
      if (
        deps.prepareChange &&
        worktreePending(session) &&
        wouldChangeFiles(parsed.data.tool_name, parsed.data.input)
      ) {
        const prepared = await deps.prepareChange(context.conversationId).catch(() => null);
        if (!prepared) {
          return reply({ allow: false, message: noBranchOfItsOwn }, {});
        }
        if (prepared.worktree) return reply({ allow: false, message: movedMessage }, {});
        session = prepared;
      }
      const verdict = await judgePermission({
        session,
        gate: deps.gate,
        toolName: parsed.data.tool_name,
        toolInput: parsed.data.input,
        signal: context.signal,
      }).catch(() => ({ allow: false as const, message: `${brand.name} could not check this request.` }));
      return reply(verdict, parsed.data.input);
    },
  };
}
