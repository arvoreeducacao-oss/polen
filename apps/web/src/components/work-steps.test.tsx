import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Message, MessagePart, ToolPart } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { AssistantMessage } from "./message-view.tsx";

function render(node: ReactNode): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/c/chat_1"]}>
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider locale="pt-BR">{node}</I18nProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

let calls = 0;

function query(sql: string, status: ToolPart["status"] = "done"): ToolPart {
  calls += 1;
  return {
    type: "tool",
    id: `call_${calls}`,
    name: "northwind_crm__query_crm",
    title: null,
    label: "Northwind CRM · Consultar o CRM",
    input: { sql },
    output: status === "done" ? '{"rowCount":1}' : null,
    status,
  };
}

function sheet(version: number, status: ToolPart["status"] = "done"): MessagePart[] {
  calls += 1;
  const call: ToolPart = {
    type: "tool",
    id: `call_${calls}`,
    name: version === 1 ? "create_spreadsheet" : "edit_spreadsheet",
    title: null,
    input: version === 1 ? { title: "Forecast" } : { id: "art_sheet", baseVersion: version - 1 },
    output:
      status === "done"
        ? JSON.stringify({ artifactId: "art_sheet", version, title: "Forecast", kind: "spreadsheet" })
        : null,
    status,
  };
  if (status !== "done") return [call];
  return [
    call,
    {
      type: "artifact",
      artifactId: "art_sheet",
      version,
      title: "Forecast",
      kind: "spreadsheet",
      change: version > 1 ? { unit: "cell", changed: 2, added: 0, removed: 0 } : null,
    },
  ];
}

function answer(parts: MessagePart[], extra: Partial<Message> = {}): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts,
    model: { connectionId: "con_1", modelId: "sonnet" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Northwind",
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-11-30T12:04:29.000Z",
    finishedAt: "2026-11-30T12:08:46.000Z",
    ...extra,
  };
}

const count = (html: string, text: string) => html.split(text).length - 1;

describe("the work of a finished answer", () => {
  it("says how long it worked and what it did, instead of how many tools it used", () => {
    const html = render(
      <AssistantMessage
        message={answer([query("a"), query("b"), ...sheet(1), ...sheet(2), { type: "text", text: "Pronto." }])}
      />,
    );
    expect(html).toContain("Trabalhou 4 min");
    expect(html).toContain("2 passos em Northwind CRM, planilha em 2 versões");
    expect(html).not.toContain("ferramenta");
  });

  it("shows one card per artifact at its final version, however many times the answer edited it", () => {
    const html = render(
      <AssistantMessage
        message={answer([
          ...sheet(1),
          ...sheet(2),
          ...sheet(3),
          ...sheet(4),
          ...sheet(5),
          { type: "text", text: "Pronto." },
        ])}
      />,
    );
    expect(count(html, "artifact-card-title")).toBe(1);
    expect(html).toContain("Planilha, versão 5 · 4 edições nesta resposta");
    expect(html).not.toContain("Planilha, versão 1");
  });

  it("leaves out the time when the answer is older than the finish time", () => {
    const html = render(<AssistantMessage message={answer([query("a")], { finishedAt: null })} />);
    expect(html).toContain("Trabalhou");
    expect(html).not.toContain("Trabalhou 0");
  });
});

describe("the work while the answer is being written", () => {
  it("shows only the latest thought, the step running now and the card changing in place", () => {
    const html = render(
      <AssistantMessage
        message={answer(
          [
            { type: "reasoning", text: "Primeiro o mapa de dados." },
            query("a"),
            { type: "reasoning", text: "Agora a planilha." },
            ...sheet(1),
            ...sheet(2),
            ...sheet(3, "running"),
          ],
          { status: "streaming", finishedAt: null },
        )}
      />,
    );
    expect(html).toContain("Trabalhando");
    expect(html).toContain("4 passos");
    expect(html).toContain("Agora a planilha.");
    expect(html).not.toContain("Primeiro o mapa de dados.");
    expect(html).toContain("Montando a planilha");
    expect(html).toContain("versão 3");
    expect(count(html, "artifact-card-title")).toBe(1);
    expect(html).toContain("Planilha, versão 3 · mudando agora");
  });
});
