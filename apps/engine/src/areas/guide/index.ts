import { z } from "zod";
import {
  OpenSettingsInput,
  SettingsPageId,
  desktopOnlySettingsPages,
  openSettingsToolName,
  type Connection,
} from "@polen/shared";
import type { Locale } from "@polen/shared/i18n";
import type { TurnRequest } from "../../chat/chat-service.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import { parseToolInput, toolDefinition } from "../work/tool-schema.ts";
import { guideIndex, guideLabel, guideTopic, guideTopicIds } from "./topics.ts";
import { brand } from "@polen/shared/brand";

export const guideToolName = "polen_guide";

const GuideInput = z.object({
  topic: z
    .enum(guideTopicIds)
    .optional()
    .describe("The topic to read. Leave it out to list the topics and what each one covers."),
});

type GuideState = { locale: Locale; webSearch: boolean; connections: Connection[] };

const settingsPageSummaries: Record<SettingsPageId, string> = {
  connectors: "connect apps and services",
  secrets: "the passwords and API keys in the vault of this computer",
  skills: "the person's skills",
  memory: `what ${brand.name} remembers about the person`,
  instructions: "the person's own instructions for every chat",
  ai: "connected AIs, models and usage",
  data: "export or delete the person's data",
  devices: "the person's computers and phone",
  apps: "installed apps, desktop app only",
  this_computer: `let the company's ${brand.name} work on this computer, desktop app only`,
  your_browser: "use the person's own browser, desktop app only",
  general: "language, theme, microphone and other general settings",
};

const OpenSettingsArguments = OpenSettingsInput.extend({
  page: SettingsPageId.describe(
    `The page to open: ${Object.entries(settingsPageSummaries)
      .map(([page, summary]) => `${page} (${summary})`)
      .join(", ")}.`,
  ),
});

function webSearchLabel(locale: Locale): string {
  return `${guideLabel("composer.tools", locale)} → ${guideLabel("composer.webSearch", locale)}`;
}

function liveState(state: GuideState): string {
  const connected = state.connections.map((connection) => `${connection.label} (${connection.status})`);
  return [
    `Connected AIs: ${connected.length > 0 ? connected.join(", ") : "none"}.`,
    `Web search for this message: ${state.webSearch ? "on" : "off"}.`,
    `Interface language: ${state.locale}.`,
  ].join("\n");
}

export function guideInstructions(state: Pick<GuideState, "locale" | "webSearch">): string[] {
  const instructions = [
    `You are running inside ${brand.name}, the app the person is using right now. When they ask how to do something in ${brand.name}, where a setting is or how to connect or set something up, or when they ask for something this chat cannot do because a feature is off, call ${guideToolName} before you answer. Give the steps with the exact labels it returns, in quotes, and never invent buttons, menus or settings.`,
    `When the person needs a page of ${brand.name}'s settings and one of the pages of ${openSettingsToolName} fits, call ${openSettingsToolName}: the chat shows them a button that opens it. Then say in one sentence what to do on that page, and do not describe how to get there.`,
  ];
  if (!state.webSearch) {
    instructions.push(
      `Web search is off for this message. If the person asks you to search the web or check something recent, say so in one sentence and tell them to turn on ${webSearchLabel(state.locale)} next to the message box, then send the message again. Do not schedule a task to get around it.`,
    );
  }
  return instructions;
}

export function guideTool(state: () => Promise<GuideState>): ToolHandler {
  return {
    definition: toolDefinition(
      guideToolName,
      `Read ${brand.name}'s own guide: where each feature and setting is in the interface, with the labels in the person's language, plus what is connected right now.`,
      GuideInput,
    ),
    run: async (input) => {
      const parsed = parseToolInput(GuideInput, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const current = await state();
      const content = parsed.data.topic ? guideTopic(parsed.data.topic, current.locale) : `Topics:\n${guideIndex()}`;
      return { output: `${content}\n\nRight now:\n${liveState(current)}`, isError: false };
    },
  };
}

export function openSettingsTool(): ToolHandler {
  return {
    definition: toolDefinition(
      openSettingsToolName,
      `Show the person a button in the chat that opens a page of ${brand.name}'s settings, so they do not have to find it. It does not change any setting.`,
      OpenSettingsArguments,
    ),
    run: async (input) => {
      const parsed = parseToolInput(OpenSettingsArguments, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const elsewhere = desktopOnlySettingsPages.has(parsed.data.page)
        ? " On the web and the phone the button says that the page is only in the desktop app."
        : "";
      return {
        output: `The chat shows the person a button that opens that page.${elsewhere} Tell them in one sentence what to do there.`,
        isError: false,
      };
    },
  };
}

export function registerGuide(context: AreaContext, options: { locale: () => Promise<Locale> }): AreaModule {
  return {
    routes: [],
    contributors: [
      async (conversationId: string, request: TurnRequest) => {
        const conversation = await context.repository.getConversation(conversationId);
        if (!conversation || conversation.kind !== "chat") return { instructions: [], tools: [] };
        const locale = await options.locale();
        const webSearch = request.webSearch || request.research;
        return {
          instructions: guideInstructions({ locale, webSearch }),
          tools: [
            guideTool(async () => ({ locale, webSearch, connections: await context.connections.list() })),
            openSettingsTool(),
          ],
        };
      },
    ],
  };
}
