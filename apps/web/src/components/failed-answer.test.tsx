import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { AssistantMessage } from "./message-view.tsx";
import { brand } from "@polen/shared/brand";

function answer(overrides: Partial<Message>): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts: [],
    model: { connectionId: "con_1", modelId: "sonnet" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Northwind",
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-11-26T00:00:00Z",
    ...overrides,
  };
}

function render(message: Message, errorShownBelow = false): string {
  const noop = () => undefined;
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale="en">
        <AssistantMessage
          message={message}
          errorShownBelow={errorShownBelow}
          onRetry={noop}
          onBranch={noop}
          onFeedback={noop}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("an answer that failed", () => {
  it("shows the error where the answer would be, with retry, and none of the actions for an answer", () => {
    const html = render(answer({ status: "error", errorCode: "unreachable" }));
    expect(html).toContain(`${brand.name} could not reach the AI.`);
    expect(html).toContain(">Retry<");
    expect(html).toContain('aria-label="Retry with"');
    expect(html).not.toContain('aria-label="Copy');
    expect(html).not.toContain('aria-label="Good answer"');
    expect(html).not.toContain('aria-label="Branch from here"');
  });

  it("keeps copy for the text that came before the failure", () => {
    const html = render(answer({ status: "error", errorCode: "unknown", parts: [{ type: "text", text: "Half an" }] }));
    expect(html).toContain('aria-label="Copy');
    expect(html).not.toContain('aria-label="Good answer"');
  });

  it("leaves an empty limit failure to the notice below, which is its error and offers the way out", () => {
    const limit = {
      type: "notice" as const,
      code: "limit_reached" as const,
      fromLabel: "Northwind AI",
      toLabel: null,
      resetsAt: null,
    };
    expect(render(answer({ status: "error", errorCode: "limit_reached" }), true)).toBe("");
    expect(render(answer({ status: "error", errorCode: "limit_reached", parts: [limit] }), true)).toBe("");
  });

  it("names the connection that reached its limit instead of calling it a plan", () => {
    const html = render(answer({ status: "error", errorCode: "limit_reached", connectionLabel: "Northwind AI" }));
    expect(html).toContain("Northwind AI reached its limit");
    expect(html).not.toContain("The plan reached its limit.");
    expect(html).toContain(">Retry<");
  });

  it("keeps every action on an answer that worked", () => {
    const html = render(answer({ parts: [{ type: "text", text: "Done." }] }));
    expect(html).toContain('aria-label="Copy');
    expect(html).toContain('aria-label="Good answer"');
    expect(html).toContain('aria-label="Branch from here"');
    expect(html).not.toContain(">Retry<");
  });
});
