import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nameConversationToolName, type Message } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { AssistantMessage } from "./message-view.tsx";

const answer: Message = {
  id: "msg_1",
  conversationId: "chat_1",
  role: "assistant",
  parts: [
    {
      type: "tool",
      id: "call_1",
      name: nameConversationToolName,
      title: null,
      input: { title: "Northwind seat forecast" },
      output: null,
      status: "running",
    },
  ],
  model: { connectionId: "con_1", modelId: "sonnet" },
  modelLabel: "Sonnet 5.5",
  connectionLabel: "Northwind",
  status: "streaming",
  errorCode: null,
  usage: null,
  compareGroup: null,
  chosen: null,
  feedback: null,
  createdAt: "2026-11-27T00:00:00Z",
};

const noop = () => undefined;

function render(locale: "en" | "pt-BR"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale={locale}>
        <AssistantMessage message={answer} errorShownBelow={false} onRetry={noop} onBranch={noop} onFeedback={noop} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("naming step", () => {
  it("shows the new name instead of the tool's name", () => {
    expect(render("en")).toContain("Named the chat");
    expect(render("pt-BR")).toContain("Deu nome à conversa");
    expect(render("en")).toContain("Northwind seat forecast");
    expect(render("en")).not.toContain(nameConversationToolName);
  });
});
