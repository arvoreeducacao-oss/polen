import { createHash } from "node:crypto";
import { z } from "zod";
import { executorOps, userBrowserSetupToolName, type ExecutorQuestion, type ExecutorRefusal } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { PromptContributor } from "../chat/chat-service.ts";
import type { ToolHandler } from "../chat/turn-runner.ts";
import type { UserBrowserHost } from "../areas/user-browser/index.ts";
import {
  userBrowserInstructions,
  userBrowserNoComputerInstructions,
  userBrowserOfferInstructions,
  userBrowserOutdatedInstructions,
  userBrowserSetupDefinition,
  type UserBrowserApprovals,
} from "../areas/user-browser/tools.ts";
import { ExecutorRefused, type ExecutorCall, type ExecutorHandler } from "./client.ts";
import type { ExecutorHub, ExecutorOutcome } from "./hub.ts";
import { remoteBrowserPrefix } from "./mac-browser.ts";
import type { ExecutorExtensionStep, ExecutorPrompt } from "./mac-handlers.ts";

const maxOutputChars = 100_000;
const statusTimeoutMs = 4_000;
const callTimeoutMs = 180_000;
const setupTimeoutMs = 240_000;

const Folder = z.string().regex(/^[a-f0-9]{32}$/);
const ToolName = z.string().regex(/^user_browser_[a-z_]{1,40}$/);

export const RemoteUserBrowserTool = z.object({
  name: ToolName,
  description: z.string().max(8000),
  inputSchema: z.record(z.string(), z.unknown()),
});
export type RemoteUserBrowserTool = z.infer<typeof RemoteUserBrowserTool>;

export const RemoteUserBrowserStatus = z.object({
  state: z.enum(["not_allowed", "off", "not_connected", "ready"]),
  browser: z.string().max(200).nullable(),
  tools: z.array(RemoteUserBrowserTool).max(30),
});
export type RemoteUserBrowserStatus = z.infer<typeof RemoteUserBrowserStatus>;

const CallInput = z.object({ folder: Folder, name: ToolName, input: z.unknown() });
const SetupInput = z.object({ folder: Folder, reason: z.string().max(400) });
const ReasonInput = z.object({ reason: z.string().max(400).default("") });
const Answer = z.object({
  output: z.string().max(maxOutputChars),
  isError: z.boolean(),
  tools: z.array(RemoteUserBrowserTool).max(30).optional(),
});
type Answer = z.infer<typeof Answer>;

export function userBrowserFolder(conversationId: string): string {
  return createHash("sha256").update(`user-browser:${conversationId}`).digest("hex").slice(0, 32);
}

const refuseAll: UserBrowserApprovals = { request: async () => "deny" };

function approvalsOnDesktop(
  prompt: ExecutorPrompt,
  call: ExecutorCall,
  extensionStep: ExecutorExtensionStep | null,
): UserBrowserApprovals {
  return {
    ...(extensionStep
      ? {
          extensionStep: (actions, signal) =>
            extensionStep(actions, AbortSignal.any([signal, call.signal])).catch(() => "closed" as const),
        }
      : {}),
    request: async (request, signal) => {
      if (request.person === "allow") return "allow_always";
      if (request.person === "deny") return "deny";
      const question: ExecutorQuestion = {
        kind: "user_browser",
        message: request.message
          ? {
              key: request.message.key,
              params: Object.fromEntries(
                Object.entries(request.message.params ?? {}).map(([name, value]) => [name, String(value)]),
              ),
            }
          : null,
        title: request.title,
        detail: request.detail,
        always: request.remember !== undefined,
      };
      call.emit({ type: "mac_asking" });
      const answer = await prompt(question, signal ?? call.signal).catch(() => "deny");
      call.emit({ type: "mac_answered" });
      if (answer === "deny" || call.signal.aborted) return "deny";
      if (answer !== "always" || !request.remember) return "allow_once";
      await request.remember().catch(() => undefined);
      return "allow_always";
    },
  };
}

function definitionsOf(tools: ToolHandler[]): RemoteUserBrowserTool[] {
  return tools.map((tool) => ({
    name: tool.definition.name,
    description: tool.definition.description,
    inputSchema: tool.definition.inputSchema,
  }));
}

export function desktopUserBrowserHandlers(options: {
  host: () => UserBrowserHost | null;
  prompt: ExecutorPrompt | null;
  extensionStep?: ExecutorExtensionStep | null;
}): [string, ExecutorHandler][] {
  const hostHere = (): UserBrowserHost => {
    const host = options.host();
    if (!host) throw new ExecutorRefused("unsupported");
    return host;
  };
  const askingHere = (): ExecutorPrompt => {
    if (!options.prompt) throw new ExecutorRefused("unsupported");
    return options.prompt;
  };

  const status: ExecutorHandler = {
    run: async (): Promise<RemoteUserBrowserStatus> => {
      const host = hostHere();
      const current = await host.state();
      const tools = current.state === "ready" ? await host.tools(refuseAll).catch(() => []) : [];
      return { state: current.state, browser: current.browser, tools: definitionsOf(tools) };
    },
  };

  const call: ExecutorHandler = {
    summary: (input) => {
      const parsed = CallInput.safeParse(input);
      return parsed.success ? parsed.data.name : null;
    },
    run: async (input, executorCall): Promise<Answer> => {
      const parsed = CallInput.safeParse(input);
      if (!parsed.success) throw new ExecutorRefused("invalid");
      const host = hostHere();
      const prompt = askingHere();
      if ((await host.state()).state !== "ready") throw new ExecutorRefused("turned_off");
      const tools = await host.tools(approvalsOnDesktop(prompt, executorCall, options.extensionStep ?? null));
      const tool = tools.find((candidate) => candidate.definition.name === parsed.data.name);
      if (!tool) throw new ExecutorRefused("invalid");
      const result = await tool.run(parsed.data.input, {
        conversationId: `${remoteBrowserPrefix}${parsed.data.folder}`,
        signal: executorCall.signal,
      });
      if (executorCall.signal.aborted) throw new ExecutorRefused("cancelled");
      return { output: result.output.slice(0, maxOutputChars), isError: result.isError };
    },
  };

  const setup: ExecutorHandler = {
    summary: () => "turn on the person's browser",
    run: async (input, executorCall): Promise<Answer> => {
      const parsed = SetupInput.safeParse(input);
      if (!parsed.success) throw new ExecutorRefused("invalid");
      const host = hostHere();
      const prompt = askingHere();
      const result = await host
        .setup(approvalsOnDesktop(prompt, executorCall, options.extensionStep ?? null))
        .run(
          { reason: parsed.data.reason },
          { conversationId: `${remoteBrowserPrefix}${parsed.data.folder}`, signal: executorCall.signal },
        );
      if (executorCall.signal.aborted) throw new ExecutorRefused("cancelled");
      return {
        output: result.output.slice(0, maxOutputChars),
        isError: result.isError,
        ...(result.addTools ? { tools: definitionsOf(result.addTools) } : {}),
      };
    },
  };

  return [
    [executorOps.userBrowserStatus, status],
    [executorOps.userBrowserCall, call],
    [executorOps.userBrowserSetup, setup],
  ];
}

const refusalText: Partial<Record<ExecutorRefusal, string>> = {
  gone: `The person's computer is not connected. Ask the person to open the ${brand.name} desktop app on it, with the company VPN on.`,
  turned_off: `The person's browser on their computer is off or not connected. Call ${userBrowserSetupToolName}.`,
  unsupported: `The ${brand.name} desktop app on the person's computer is too old to use their browser. Ask the person to update it.`,
  denied_on_mac: "The person said no on their computer. Nothing was done.",
  cancelled: "The browser action was stopped.",
  timed_out: "The person's computer took too long to answer. Tell the person.",
};

function answerOf(outcome: ExecutorOutcome): Answer {
  if (!outcome.ok) return { output: refusalText[outcome.refusal] ?? "The browser action failed.", isError: true };
  const answer = Answer.safeParse(outcome.value);
  return answer.success ? answer.data : { output: "The browser action failed.", isError: true };
}

export type RemoteDesktop = { id: string; name: string };

export function latestDesktop(hub: ExecutorHub): RemoteDesktop | null {
  const [latest] = [...hub.desktops()].sort((a, b) => b.connectedAt.localeCompare(a.connectedAt));
  return latest ? { id: latest.id, name: latest.name } : null;
}

type RemoteDeps = { hub: ExecutorHub; desktop: () => RemoteDesktop | null };

export function remoteUserBrowserTools(definitions: RemoteUserBrowserTool[], deps: RemoteDeps): ToolHandler[] {
  return definitions.map((definition) => ({
    definition,
    run: async (input, context) => {
      const desktop = deps.desktop();
      if (!desktop) return { output: refusalText.gone ?? "", isError: true };
      const outcome = await deps.hub.call(
        desktop.id,
        executorOps.userBrowserCall,
        { folder: userBrowserFolder(context.conversationId), name: definition.name, input },
        { conversationId: context.conversationId, signal: context.signal, timeoutMs: callTimeoutMs },
      );
      const answer = answerOf(outcome);
      return { output: answer.output, isError: answer.isError };
    },
  }));
}

export function remoteUserBrowserSetupTool(deps: RemoteDeps): ToolHandler {
  return {
    definition: userBrowserSetupDefinition,
    run: async (raw, context) => {
      const desktop = deps.desktop();
      if (!desktop) return { output: refusalText.gone ?? "", isError: true };
      const reason = ReasonInput.safeParse(raw ?? {});
      const outcome = await deps.hub.call(
        desktop.id,
        executorOps.userBrowserSetup,
        { folder: userBrowserFolder(context.conversationId), reason: reason.success ? reason.data.reason.trim() : "" },
        { conversationId: context.conversationId, signal: context.signal, timeoutMs: setupTimeoutMs },
      );
      const answer = answerOf(outcome);
      return {
        output: answer.output,
        isError: answer.isError,
        ...(answer.tools?.length ? { addTools: remoteUserBrowserTools(answer.tools, deps) } : {}),
      };
    },
  };
}

export function remoteUserBrowserContributor(options: {
  hub: ExecutorHub;
  allowed: () => Promise<boolean>;
}): PromptContributor {
  const deps: RemoteDeps = { hub: options.hub, desktop: () => latestDesktop(options.hub) };
  const none = { instructions: [], tools: [] };
  return async () => {
    if (!(await options.allowed())) return none;
    const desktop = latestDesktop(options.hub);
    if (!desktop) return { instructions: [userBrowserNoComputerInstructions()], tools: [] };
    const outcome = await options.hub.call(
      desktop.id,
      executorOps.userBrowserStatus,
      {},
      { timeoutMs: statusTimeoutMs },
    );
    if (!outcome.ok) {
      return outcome.refusal === "unsupported"
        ? { instructions: [userBrowserOutdatedInstructions(desktop.name)], tools: [] }
        : none;
    }
    const status = RemoteUserBrowserStatus.safeParse(outcome.value);
    if (!status.success || status.data.state === "not_allowed") return none;
    if (status.data.state === "ready" && status.data.tools.length > 0) {
      return {
        instructions: [userBrowserInstructions(status.data.browser, desktop.name)],
        tools: remoteUserBrowserTools(status.data.tools, deps),
      };
    }
    return {
      instructions: [userBrowserOfferInstructions(status.data.state === "off" ? "off" : "not_connected", desktop.name)],
      tools: [remoteUserBrowserSetupTool(deps)],
    };
  };
}
