import { z } from "zod";
import type { PermissionMode } from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { noBranchOfItsOwn } from "./agent-tools.ts";
import { gateConsent, type CodeGate } from "./gate.ts";
import type { TerminalManager } from "./terminals.ts";
import { brand } from "@polen/shared/brand";

export type TerminalToolSession = { id: string; folderName: string; permissionMode: PermissionMode };

const DevServerInput = z.object({ command: z.string().min(1).max(2000) });
const ReadTerminalInput = z.object({
  terminal: z.string().max(40).optional(),
  characters: z.number().int().min(200).max(20_000).optional(),
});

export function terminalTools(deps: {
  session: (conversationId: string) => Promise<TerminalToolSession | null>;
  prepareChange?: (conversationId: string) => Promise<TerminalToolSession | null>;
  gate: CodeGate;
  terminals: TerminalManager;
  waitForUrlMs?: number;
}): ToolHandler[] {
  const devServer: ToolHandler = {
    definition: {
      name: "dev_server",
      description:
        "Start a long-running development server (for example npm run dev) in a terminal the person can see, and get its local address for the preview. Use this instead of running a server in the background with a shell command.",
      inputSchema: {
        properties: { command: { type: "string", description: "The command that starts the server." } },
        required: ["command"],
      },
    },
    run: async (raw, context) => {
      const parsed = DevServerInput.safeParse(raw);
      if (!parsed.success) return { output: "Invalid input: command is required.", isError: true };
      const session = await (deps.prepareChange ?? deps.session)(context.conversationId).catch(() => undefined);
      if (session === undefined) return { output: noBranchOfItsOwn, isError: true };
      if (!session) return { output: "This conversation has no code session.", isError: true };
      if (!(await deps.terminals.available())) {
        return { output: `Terminals are not available in this ${brand.name} build.`, isError: true };
      }
      const gate = await deps.gate.authorize({
        conversationId: session.id,
        permissionMode: session.permissionMode,
        request: { type: "command", command: parsed.data.command },
        topic: "dev_server",
        detail: parsed.data.command,
        source: session.folderName,
        signal: context.signal,
      });
      if (!gate.allowed) {
        return {
          output: "The person denied this. Do not start the server another way; ask them what they want instead.",
          isError: true,
        };
      }
      const terminal = await deps.terminals.startDevServer(session.id, parsed.data.command, gateConsent(gate));
      const url = await deps.terminals.waitForUrl(session.id, terminal.id, deps.waitForUrlMs ?? 20_000);
      return url
        ? {
            output: `The server is running in the "${terminal.title}" terminal at ${url}. The person sees it in the Preview tab.`,
            isError: false,
          }
        : {
            output: `The server started in the "${terminal.title}" terminal, but no local address showed up yet. Read its output with read_terminal.`,
            isError: false,
          };
    },
  };

  const readTerminal: ToolHandler = {
    definition: {
      name: "read_terminal",
      description:
        "Read the recent output of the terminals in this session, including commands the person typed and the dev server log.",
      inputSchema: {
        properties: {
          terminal: { type: "string", description: "A terminal id from a previous result; leave empty for all." },
          characters: { type: "integer", description: "How much recent output to read per terminal (default 4000)." },
        },
      },
    },
    run: async (raw, context) => {
      const parsed = ReadTerminalInput.safeParse(raw ?? {});
      if (!parsed.success) return { output: "Invalid input.", isError: true };
      const session = await deps.session(context.conversationId);
      if (!session) return { output: "This conversation has no code session.", isError: true };
      const output = deps.terminals.recentOutput(
        session.id,
        parsed.data.terminal ?? null,
        parsed.data.characters ?? 4000,
      );
      return { output: output.trim() || "The terminals have no output yet.", isError: false };
    },
  };

  return [devServer, readTerminal];
}
