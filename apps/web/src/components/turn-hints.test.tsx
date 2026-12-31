import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Message, MessageHint } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { Locale } from "@polen/shared/i18n";
import { I18nProvider } from "../lib/i18n.tsx";
import { AssistantMessage } from "./message-view.tsx";
import { TurnHints } from "./turn-hints.tsx";

const connectorHint: MessageHint = {
  code: "use_connector",
  connector: "Google Sheets",
  site: "docs.google.com",
  uses: 20,
  dismissed: false,
};
const waitHint: MessageHint = { code: "approval_wait", minutes: 35, dismissed: false };
const noop = () => undefined;

function render(node: React.ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider locale={locale}>{node}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function answer(overrides: Partial<Message>): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts: [{ type: "text", text: "Here is the summary." }],
    model: { connectionId: "con_1", modelId: "sonnet" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Northwind",
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-11-30T14:00:00Z",
    ...overrides,
  };
}

describe("the tips under an answer", () => {
  it("show nothing when there is no tip", () => {
    expect(render(<TurnHints hints={[]} onDismissHint={noop} />)).toBe("");
  });

  it("show one tip with its numbers and a way to dismiss it", () => {
    const html = render(<TurnHints hints={[connectorHint]} onDismissHint={noop} />);
    expect(html).toContain('aria-label="Tips for this chat"');
    expect(html).toContain(`${brand.name} opened docs.google.com in the browser 20 times.`);
    expect(html).toContain("Google Sheets is connected");
    expect(html).toContain('aria-label="Dismiss tip"');
  });

  it("show two tips, with the way to turn on notifications", () => {
    const html = render(<TurnHints hints={[connectorHint, waitHint]} onDismissHint={noop} />, "pt-BR");
    expect(html).toContain("O Pólen abriu docs.google.com no navegador 20 vezes.");
    expect(html).toContain("Um pedido esperou 35 min pelo seu OK.");
    expect(html).toContain('href="/settings/devices"');
    expect(html).toContain("Ligar notificações");
    expect(html.match(/class="turn-hint"/g)).toHaveLength(2);
  });

  it("hide the tips the person dismissed", () => {
    expect(render(<TurnHints hints={[{ ...connectorHint, dismissed: true }]} onDismissHint={noop} />)).toBe("");
    const html = render(<TurnHints hints={[{ ...connectorHint, dismissed: true }, waitHint]} onDismissHint={noop} />);
    expect(html).not.toContain("docs.google.com");
    expect(html.match(/class="turn-hint"/g)).toHaveLength(1);
  });

  it("offer the next step of each tip", () => {
    const html = render(
      <TurnHints
        hints={[
          { code: "tool_failing", tool: "user_browser_setup", failures: 4, fix: "user_browser", dismissed: false },
        ]}
        onAsk={noop}
      />,
    );
    expect(html).toContain("Using your browser failed 4 times.");
    expect(html).toContain(`Ask ${brand.name} how to fix it`);
    expect(html).not.toContain("user_browser_setup");
    expect(html).not.toContain("Dismiss tip");
  });

  it("send a failing connector to the connectors page", () => {
    const html = render(
      <TurnHints
        hints={[
          { code: "tool_failing", tool: "Google Sheets · Read range", failures: 3, fix: "connector", dismissed: false },
        ]}
      />,
    );
    expect(html).toContain("Google Sheets · Read range failed 3 times.");
    expect(html).toContain('href="/settings/connectors"');
  });

  it("show under a finished answer, not while it streams or in a side-by-side comparison", () => {
    const hinted = answer({ hints: [connectorHint] });
    expect(render(<AssistantMessage message={hinted} onDismissHint={noop} />)).toContain("turn-hints");
    expect(render(<AssistantMessage message={{ ...hinted, status: "streaming" }} />)).not.toContain("turn-hints");
    expect(render(<AssistantMessage message={hinted} compact />)).not.toContain("turn-hints");
    expect(render(<AssistantMessage message={answer({})} />)).not.toContain("turn-hints");
  });
});
