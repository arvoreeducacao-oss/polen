import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Approval, ApprovalSecret, Message, ToolPart } from "@polen/shared";
import { translate, type Locale, type MessageKey } from "@polen/shared/i18n";
import { secretToolTitle } from "../screens/personalize/vault/tool-title.ts";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";
import { AssistantMessage } from "./message-view.tsx";

function request(secret: Partial<ApprovalSecret> = {}): Approval {
  return {
    id: "apr_1",
    conversationId: "chat_1",
    messageId: null,
    kind: "secret",
    title: "Northwind CRM API key",
    detail: "",
    source: "NORTHWIND_CRM_KEY",
    status: "pending",
    decision: null,
    sessionAllowed: false,
    secret: {
      name: "NORTHWIND_CRM_KEY",
      label: "Chave de API do Northwind CRM",
      reason: "Para ler os negócios de dezembro",
      url: "https://crm.northwind.test/settings/api",
      refused: false,
      ...secret,
    },
    createdAt: "2026-12-07T10:00:00Z",
  };
}

function render(node: ReactNode, locale: Locale = "pt-BR"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/c/chat_1"]}>
        <I18nProvider locale={locale}>{node}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the card that asks for a key", () => {
  it("shows the label, why, a password field, the page that makes the key and the name the model gets", () => {
    const html = render(<ApprovalCard approval={request()} />);
    expect(html).toContain("Chave de API do Northwind CRM");
    expect(html).toContain("Para ler os negócios de dezembro");
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="off"');
    expect(html).toContain("Cole a chave aqui");
    expect(html).toContain('href="https://crm.northwind.test/settings/api"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Criar a chave");
    expect(html).toContain("O modelo recebe só o nome");
    expect(html).toContain("NORTHWIND_CRM_KEY");
    expect(html).toContain("Agora não");
    expect(html).toContain("Guardar no cofre");
  });

  it("has no button to make the key without a page, and never one for an address that is not a web page", () => {
    expect(render(<ApprovalCard approval={request({ url: null })} />)).not.toContain('data-el="secret-open-site"');
    expect(render(<ApprovalCard approval={request({ url: "javascript:alert(1)" })} />)).not.toContain(
      'data-el="secret-open-site"',
    );
  });

  it("says the service refused the key in the vault", () => {
    expect(render(<ApprovalCard approval={request({ refused: true })} />)).toContain(
      "O serviço recusou a chave do cofre",
    );
  });

  it("only offers not now on another device, where the key would leave the computer", () => {
    const html = render(<ApprovalCard approval={request()} send={async () => undefined} />, "en");
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('data-el="secret-save"');
    expect(html).toContain("Not now");
    expect(html).toContain("on the computer that asked");
  });
});

function step(status: ToolPart["status"]): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts: [
      {
        type: "tool",
        id: "call_1",
        name: "request_secret",
        title: null,
        input: { name: "NORTHWIND_CRM_KEY", label: "Chave de API do Northwind CRM", reason: "Para ler os negócios" },
        output: null,
        status,
      },
    ],
    model: { connectionId: "con_1", modelId: "sonnet" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Northwind",
    status: status === "running" ? "streaming" : "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-12-07T10:00:00.000Z",
    finishedAt: status === "running" ? null : "2026-12-07T10:01:00.000Z",
  };
}

describe("the vault step in the answer", () => {
  it("names the key while it waits, never with its value", () => {
    const html = render(<AssistantMessage message={step("running")} />);
    expect(html).toContain("Espera a chave");
    expect(html).toContain("NORTHWIND_CRM_KEY");
  });

  it("sums up a finished answer as a step in the vault", () => {
    expect(render(<AssistantMessage message={step("done")} />)).toContain("1 passo em cofre");
  });

  it("says the person saved the key, or that it was not saved", () => {
    const t = (key: MessageKey) => translate("pt-BR", key);
    const part = step("done").parts[0] as ToolPart;
    expect(secretToolTitle(part, t)).toEqual({ verb: "Você guardou a chave no cofre", detail: "NORTHWIND_CRM_KEY" });
    expect(secretToolTitle({ ...part, status: "error" }, t)?.verb).toBe("A chave não foi guardada");
    expect(secretToolTitle({ ...part, name: "mcp__moss__request_secret" }, t)?.verb).toBe(
      "Você guardou a chave no cofre",
    );
    expect(secretToolTitle({ ...part, name: "bash" }, t)).toBeNull();
  });
});
