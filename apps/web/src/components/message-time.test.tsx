import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Message } from "@polen/shared";
import { formatMessageFullTime, formatMessageTime, I18nProvider } from "../lib/i18n.tsx";
import { CodeAssistantMessage } from "../screens/code/code-message.tsx";
import { AssistantMessage, UserMessage } from "./message-view.tsx";

function render(node: ReactNode, locale: "en" | "pt-BR" = "pt-BR"): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider locale={locale}>{node}</I18nProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function makeMessage(overrides: Partial<Message>): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts: [{ type: "text", text: "Answer" }],
    model: { connectionId: "con_1", modelId: "claude-sonnet-5-5" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Claude plan",
    status: "done",
    errorCode: null,
    usage: { inputTokens: 1200, outputTokens: 300, costMicros: null },
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-12-12T13:15:00.000Z",
    finishedAt: "2026-12-12T13:15:24.000Z",
    ...overrides,
  };
}

describe("message timestamp formatting", () => {
  const now = new Date(2026, 11, 15, 16, 0, 0);
  const today = new Date(2026, 11, 15, 14, 32, 0).toISOString();
  const earlierThisYear = new Date(2026, 11, 12, 10, 15, 0).toISOString();
  const previousYear = new Date(2025, 11, 12, 10, 15, 0).toISOString();

  it("shows only time on the same day, date and time on another day, and year on older years", () => {
    expect(formatMessageTime("pt-BR", today, now)).toBe("14:32");
    expect(formatMessageTime("pt-BR", earlierThisYear, now)).toBe("12 de dez, 10:15");
    expect(formatMessageTime("pt-BR", previousYear, now)).toContain("2025");
    expect(formatMessageTime("pt-BR", previousYear, now)).toContain("10:15");

    expect(formatMessageTime("en", today, now)).toMatch(/0?2:32\s?PM/i);
    expect(formatMessageTime("en", earlierThisYear, now)).toMatch(/Dec 12, 10:15\s?AM/i);
    expect(formatMessageTime("en", previousYear, now)).toMatch(/Dec 12, 2025, 10:15\s?AM/i);
  });

  it("returns empty string for invalid timestamps", () => {
    expect(formatMessageTime("pt-BR", "not-a-date", now)).toBe("");
    expect(formatMessageFullTime("pt-BR", "not-a-date")).toBe("");
  });
});

describe("message timestamps in conversation views", () => {
  const oldTime = new Date(2025, 11, 12, 10, 15, 0).toISOString();
  const finishTime = new Date(2025, 11, 12, 10, 16, 0).toISOString();

  it("shows timestamp on user messages with and without edit controls", () => {
    const userMsg = makeMessage({ role: "user", model: null, modelLabel: null, createdAt: oldTime, finishedAt: null });

    const inChat = render(<UserMessage message={userMsg} onEdit={async () => undefined} />);
    expect(inChat).toContain('class="msg-u-acts"');
    expect(inChat).toContain("<time");
    expect(inChat).toContain(`dateTime="${oldTime}"`);
    expect(inChat).toContain("10:15");

    const inCode = render(<UserMessage message={userMsg} />);
    expect(inCode).toContain('class="msg-u-meta"');
    expect(inCode).toContain("<time");
    expect(inCode).toContain("10:15");

    const hidden = render(<UserMessage message={userMsg} showTime={false} />);
    expect(hidden).not.toContain("<time");
  });

  it("shows finish timestamp on finished assistant messages including auto mode, and hides while streaming", () => {
    const done = makeMessage({ createdAt: oldTime, finishedAt: finishTime });
    const html = render(<AssistantMessage message={done} onRetry={() => undefined} />);
    expect(html).toContain(`dateTime="${finishTime}"`);
    expect(html).toContain("10:16");

    const autoMsg = makeMessage({
      createdAt: oldTime,
      finishedAt: finishTime,
      auto: {
        kind: "analysis",
        confidence: 0.9,
        classifiedBy: "rules",
        reason: { by: "rule", rule: "mentions_data" },
        source: "default",
        tier: "balanced",
        skipped: [],
      },
    });
    const autoHtml = render(<AssistantMessage message={autoMsg} onRetry={() => undefined} />);
    expect(autoHtml).toContain(`dateTime="${finishTime}"`);
    expect(autoHtml).toContain("10:16");
    expect(autoHtml).not.toContain('class="meta"');

    const streaming = render(<AssistantMessage message={makeMessage({ status: "streaming", finishedAt: null })} />);
    expect(streaming).not.toContain("<time");
  });

  it("shows timestamp on finished code assistant messages and suppresses on streaming or empty limit errors", () => {
    const done = makeMessage({ createdAt: oldTime, finishedAt: finishTime });
    const html = render(<CodeAssistantMessage message={done} />);
    expect(html).toContain('class="code-msg-meta"');
    expect(html).toContain(`dateTime="${finishTime}"`);
    expect(html).toContain("10:16");

    expect(
      render(<CodeAssistantMessage message={makeMessage({ status: "streaming", finishedAt: null })} />),
    ).not.toContain("<time");
    expect(
      render(
        <CodeAssistantMessage
          message={makeMessage({ status: "error", errorCode: "limit_reached", parts: [] })}
          errorShownBelow
        />,
      ),
    ).not.toContain("<time");
  });
});
