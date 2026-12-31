import { z } from "zod";
import { userBrowserLinkMessageKey, userBrowserToolPrefix } from "@polen/shared";
import { translate } from "@polen/shared/i18n";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { BrowserLinks } from "./links.ts";
import { userBrowserSetupDefinition, type UserBrowserApprovals } from "./tools.ts";

const SetupInput = z.object({ reason: z.string().max(400).default("") });
const connectWaitMs = 30_000;
const connectPollMs = 250;

function connectedWithin(check: () => boolean, waitMs: number, pollMs: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (check()) return resolve(true);
    const finish = (value: boolean) => {
      clearInterval(poll);
      clearTimeout(deadline);
      signal.removeEventListener("abort", stop);
      resolve(value);
    };
    const stop = () => finish(false);
    const poll = setInterval(() => {
      if (check()) finish(true);
    }, pollMs);
    const deadline = setTimeout(() => finish(check()), waitMs);
    signal.addEventListener("abort", stop, { once: true });
  });
}

export function linkedBrowserSetupTool(deps: {
  links: Pick<BrowserLinks, "latest">;
  approvals: UserBrowserApprovals;
  allowed: () => Promise<boolean>;
  tools: () => ToolHandler[];
  waitMs?: number;
  pollMs?: number;
}): ToolHandler {
  return {
    definition: userBrowserSetupDefinition,
    run: async (raw, context) => {
      const input = SetupInput.safeParse(raw ?? {});
      const reason = input.success ? input.data.reason.trim() : "";
      if (!(await deps.allowed())) {
        return { output: "The person's company does not allow using their own browser.", isError: true };
      }
      if (!deps.links.latest()) {
        const decision = await deps.approvals.request(
          {
            conversationId: context.conversationId,
            messageId: null,
            kind: "tool",
            title: translate("en", userBrowserLinkMessageKey, {}),
            message: { key: userBrowserLinkMessageKey, params: {} },
            detail: reason,
            source: "browser",
            scopeKey: "user-browser-link",
            needsPerson: true,
          },
          context.signal,
        );
        if (decision === "deny") {
          return {
            output: "The person did not link a browser. Do the task without it, or ask them what they want instead.",
            isError: true,
          };
        }
        const connected = await connectedWithin(
          () => deps.links.latest() !== null,
          deps.waitMs ?? connectWaitMs,
          deps.pollMs ?? connectPollMs,
          context.signal,
        );
        if (context.signal.aborted) return { output: "The browser setup was stopped.", isError: true };
        if (!connected) {
          return {
            output:
              "The browser was linked but did not connect. Ask the person to keep that browser open, and try again.",
            isError: true,
          };
        }
      }
      const linked = deps.links.latest();
      const tools = deps.tools();
      if (!linked || tools.length === 0) {
        return { output: "The person's browser is not connected right now. Tell the person.", isError: true };
      }
      return {
        output: `The person's browser${linked.browser ? ` (${linked.browser})` : ""} is connected. Use the ${userBrowserToolPrefix}* tools now.`,
        isError: false,
        addTools: tools,
      };
    },
  };
}
