import { companyHasFeature } from "@polen/shared";
import type { AreaContext, AreaModule } from "../context.ts";
import type { ConnectorReads } from "../personalize/connectors/connector-reads.ts";
import { readyWidget, widgetRoutes } from "./routes.ts";
import { makeWidgetTool, widgetInstructions } from "./tool.ts";

export type WidgetsOptions = {
  reads: ConnectorReads;
  person: () => Promise<{ timeZone: string; locale: string }>;
  now?: () => number;
};

export function registerWidgets(
  context: Pick<AreaContext, "company" | "repository">,
  options: WidgetsOptions,
): AreaModule {
  const now = options.now ?? Date.now;
  const tool = makeWidgetTool({
    reads: options.reads,
    clock: async () => {
      const { timeZone, locale } = await options.person();
      return { now: now(), timeZone, locale };
    },
    earlier: async (conversationId, id) => {
      const messages = await context.repository.listMessages(conversationId);
      return readyWidget(
        messages.flatMap((message) => message.parts),
        id,
      );
    },
  });
  const routes = widgetRoutes({
    repository: context.repository,
    company: context.company,
    reads: options.reads,
    person: options.person,
  });
  return {
    routes: [{ path: "/widgets", app: routes }],
    contributors: [
      async (conversationId) => {
        const none = { instructions: [], tools: [] };
        const company = await context.company.me().catch(() => null);
        if (!company || !companyHasFeature(company, "phone-widgets")) return none;
        const conversation = await context.repository.getConversation(conversationId);
        if (!conversation || conversation.kind !== "chat" || conversation.incognito) return none;
        return { instructions: [widgetInstructions], tools: [tool] };
      },
    ],
  };
}
