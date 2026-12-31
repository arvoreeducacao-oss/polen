import { createHash } from "node:crypto";
import { z } from "zod";
import { executorOps } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { ToolHandler } from "../chat/turn-runner.ts";
import type { BrowserDriver } from "../areas/code/browser/driver.ts";
import { browserToolDefinition, type BrowserApprovals } from "../areas/code/browser/tools.ts";
import { ExecutorRefused, type ExecutorHandler } from "./client.ts";
import type { ExecutorHub } from "./hub.ts";
import type { ExecutorPrompt } from "./mac-handlers.ts";

export const remoteBrowserPrefix = "cloud-";

const maxOutputChars = 100_000;

export const BrowserAct = z.object({
  folder: z.string().regex(/^[a-f0-9]{32}$/),
  input: z.unknown(),
});

const BrowserAnswer = z.object({ output: z.string().max(maxOutputChars), isError: z.boolean() });

export function browserFolder(conversationId: string): string {
  return createHash("sha256").update(`browser:${conversationId}`).digest("hex").slice(0, 32);
}

export function isRemoteBrowsing(conversationId: string): boolean {
  return conversationId.startsWith(remoteBrowserPrefix);
}

export type SharedBrowser = {
  toolWith: (approvals: BrowserApprovals) => ToolHandler;
  live?: () => Promise<BrowserDriver | null>;
};

export function macBrowserHandler(options: {
  browser: () => SharedBrowser | null;
  prompt: ExecutorPrompt | null;
}): ExecutorHandler {
  return {
    summary: (input) => {
      const act = BrowserAct.safeParse(input);
      const action = z.object({ action: z.string().max(20) }).safeParse(act.data?.input);
      return action.success ? `browser ${action.data.action}` : null;
    },
    run: async (input, call) => {
      const act = BrowserAct.safeParse(input);
      if (!act.success) throw new ExecutorRefused("invalid");
      const browser = options.browser();
      const prompt = options.prompt;
      if (!browser || !prompt) throw new ExecutorRefused("unsupported");
      const approvals: BrowserApprovals = {
        request: async (request, signal) => {
          call.emit({ type: "mac_asking" });
          const answer = await prompt(
            {
              kind: "browser",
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
            },
            signal ?? call.signal,
          ).catch(() => "deny");
          call.emit({ type: "mac_answered" });
          return answer !== "deny" && !call.signal.aborted ? "allow_once" : "deny";
        },
      };
      const result = await browser
        .toolWith(approvals)
        .run(act.data.input, { conversationId: `${remoteBrowserPrefix}${act.data.folder}`, signal: call.signal });
      if (call.signal.aborted) throw new ExecutorRefused("cancelled");
      return { output: result.output.slice(0, maxOutputChars), isError: result.isError };
    },
  };
}

const refusals: Partial<Record<string, string>> = {
  gone: `The computer is not connected. Ask the person to open ${brand.name} on it, with the company VPN on.`,
  turned_off: `The computer is not connected. Ask the person to open ${brand.name} on it, with the company VPN on.`,
  unsupported: "The browser is not ready on the computer.",
  denied_on_mac: "The person said no on their computer. Nothing was sent.",
  cancelled: "The browser action was stopped.",
};

export function macBrowserTool(options: {
  hub: ExecutorHub;
  deviceFor: (conversationId: string) => Promise<string | null>;
}): ToolHandler {
  return {
    definition: browserToolDefinition,
    run: async (input, context) => {
      const device = await options.deviceFor(context.conversationId);
      if (!device) return { output: refusals.gone ?? "", isError: true };
      const outcome = await options.hub.call(
        device,
        executorOps.browser,
        { folder: browserFolder(context.conversationId), input },
        { conversationId: context.conversationId, signal: context.signal, timeoutMs: 120_000 },
      );
      if (!outcome.ok) return { output: refusals[outcome.refusal] ?? "The browser action failed.", isError: true };
      const answer = BrowserAnswer.safeParse(outcome.value);
      return answer.success ? answer.data : { output: "The browser action failed.", isError: true };
    },
  };
}
