import {
  maxAgentOutputFileBytes,
  maxAgentOutputFiles,
  makeWidgetToolName,
  maxAgentOutputTotalBytes,
  showLiveViewToolName,
  type ModelSelection,
  type TurnFile,
} from "@polen/shared";
import type { ScratchOutputs } from "../code/index.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import { meetingReminder, slackInstructions } from "./instructions.ts";
import { slackRoutes } from "./routes.ts";
import { SlackService } from "./service.ts";
import { SlackStore } from "./store.ts";

export type SlackModule = AreaModule & { channelConversation: (conversationId: string) => Promise<boolean> };

export type SlackOptions = {
  chatModel: () => Promise<ModelSelection | null>;
  now?: () => number;
  scratchOutputs?: () => ScratchOutputs | null;
};

export function registerSlack(context: AreaContext, options: SlackOptions): SlackModule {
  if (context.config.mode !== "server") {
    return { routes: [], contributors: [], channelConversation: async () => false };
  }
  const service = new SlackService({
    store: new SlackStore(context.db),
    chat: context.chat,
    repository: context.repository,
    runner: context.runner,
    approvals: context.approvals,
    chatModel: options.chatModel,
    turnFiles: (files, conversationId) => saveTurnFiles(context, files, conversationId),
    outputFiles: async (turn) => {
      const outputs = options.scratchOutputs?.();
      if (!outputs || (await context.company.me())?.autonomous !== true) return [];
      return sendOutputFiles(context, outputs, turn);
    },
    now: options.now ?? Date.now,
  });
  return {
    routes: [{ path: "/slack", app: slackRoutes(service) }],
    contributors: [
      async (conversationId) => {
        const place = await service.placeOf(conversationId);
        if (!place) return { instructions: [], tools: [] };
        return {
          instructions: [slackInstructions(place)],
          tools: [],
          withhold: (toolName: string) => toolName === showLiveViewToolName || toolName === makeWidgetToolName,
          ...(place === "meeting" ? { onlyReadOnly: true, context: [meetingReminder] } : {}),
        };
      },
    ],
    channelConversation: (conversationId) => service.channelConversation(conversationId),
  };
}

export type TurnFileSources = {
  company: Pick<AreaContext["company"], "agentInputFile">;
  files: Pick<AreaContext["files"], "save">;
};

export async function saveTurnFiles(
  context: TurnFileSources,
  files: readonly TurnFile[],
  conversationId: string,
): Promise<string[]> {
  const ids: string[] = [];
  for (const file of files) {
    const bytes = await context.company.agentInputFile(file.id).catch(() => null);
    if (!bytes) return ids;
    const saved = await context.files.save({ name: file.name, mime: file.mime, bytes, conversationId });
    ids.push(saved.id);
  }
  return ids;
}

export type OutputFileTargets = { company: Pick<AreaContext["company"], "uploadAgentOutputFile"> };

export async function sendOutputFiles(
  context: OutputFileTargets,
  outputs: ScratchOutputs,
  turn: { requestId: string; conversationId: string; since: number },
): Promise<TurnFile[]> {
  const files = await outputs(turn.conversationId, turn.since, {
    maxFiles: maxAgentOutputFiles,
    maxFileBytes: maxAgentOutputFileBytes,
    maxTotalBytes: maxAgentOutputTotalBytes,
  });
  const sent: TurnFile[] = [];
  for (const file of files) sent.push(await context.company.uploadAgentOutputFile(turn.requestId, file));
  return sent;
}
