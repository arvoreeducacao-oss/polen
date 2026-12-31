import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { AssistantMessage } from "./message-view.tsx";

function answer(overrides: Partial<Message>): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts: [{ type: "text", text: "Here are the six slides." }],
    model: { connectionId: "con_plan", modelId: "claude-sonnet-5-5" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Claude plan",
    status: "done",
    errorCode: null,
    usage: { inputTokens: 14_200, outputTokens: 3_900, costMicros: null },
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-11-27T13:00:00Z",
    ...overrides,
  };
}

function render(message: Message, locale: "en" | "pt-BR" = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale={locale}>
        <AssistantMessage message={message} onRetry={() => undefined} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const decision: NonNullable<Message["auto"]> = {
  kind: "slides_design",
  confidence: 0.85,
  classifiedBy: "rules",
  reason: { by: "rule", rule: "mentions_slides" },
  source: "default",
  tier: "balanced",
  skipped: [],
};

describe("the Automatic line on an answer", () => {
  it("names the model and the kind in one line, with the card closed", () => {
    const html = render(answer({ auto: decision }), "pt-BR");
    expect(html).toContain("Automático: Sonnet 5.5");
    expect(html).toContain('class="auto-kind">slides e design<');
    expect(html).toContain('class="auto-line" aria-expanded="false"');
    expect(html).not.toContain('class="meta"');
  });

  it("keeps the usual line for a model the person picked", () => {
    const html = render(answer({ auto: null }));
    expect(html).toContain('class="meta"');
    expect(html).toContain("Claude plan");
    expect(html).not.toContain("auto-line");
  });
});
