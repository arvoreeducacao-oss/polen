import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Approval, Message } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";
import { AssistantMessage } from "./message-view.tsx";

function wrap(node: ReactNode, locale: "en" | "pt-BR" = "pt-BR"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale={locale}>{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

const answer: Message = {
  id: "msg_1",
  conversationId: "chat_1",
  role: "assistant",
  parts: [
    {
      type: "tool",
      id: "call_1",
      name: "northwind_crm__query_crm",
      title: null,
      label: "Northwind CRM · Consultar o CRM",
      input: { sql: "select 1" },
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

function approval(alwaysAllowed: boolean): Approval {
  return {
    id: "apr_1",
    conversationId: "chat_1",
    messageId: null,
    kind: "tool",
    title: "Northwind CRM · Marcar a conta",
    detail: "{}",
    source: "Northwind CRM",
    status: "pending",
    decision: null,
    sessionAllowed: true,
    alwaysAllowed,
    createdAt: "2026-11-27T00:00:00Z",
  };
}

describe("connector tools for people", () => {
  it("shows a connector tool call by its friendly name, not the name the model uses", () => {
    const noop = () => undefined;
    const html = wrap(
      <AssistantMessage message={answer} errorShownBelow={false} onRetry={noop} onBranch={noop} onFeedback={noop} />,
    );
    expect(html).toContain("Northwind CRM · Consultar o CRM");
    expect(html).not.toContain("northwind_crm__query_crm");
  });

  it("offers to always allow a tool only when the request allows it", () => {
    expect(wrap(<ApprovalCard approval={approval(true)} />)).toContain("Sempre permitir esta ferramenta");
    expect(wrap(<ApprovalCard approval={approval(false)} />)).not.toContain("Sempre permitir esta ferramenta");
  });
});
