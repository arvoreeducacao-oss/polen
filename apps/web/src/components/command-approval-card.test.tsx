import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";

function commandRequest(key: string, params: Record<string, string> = {}): Approval {
  return {
    id: "apr_command",
    conversationId: "chat_1",
    messageId: null,
    kind: "network",
    title: "Install packages?",
    message: { key, params },
    detail: "python3 -m pip install --user openpyxl pandas",
    source: "Northwind",
    status: "pending",
    decision: null,
    sessionAllowed: true,
    alwaysAllowed: true,
    createdAt: "2026-11-30T10:00:00Z",
  };
}

function render(approval: Approval): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider locale="pt-BR">
          <ApprovalCard approval={approval} send={async () => undefined} />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the card that asks to run a command", () => {
  it("names the kind of action it will stop asking about", () => {
    const packages = render(commandRequest("code.approval.packages"));
    expect(packages).toContain("Instalar pacotes?");
    expect(packages).toContain("Sempre permitir instalar pacotes");
    expect(packages).toContain('data-el="allow-once"');
    expect(packages).toContain('data-el="allow-session"');
    expect(packages).toContain("Dá para desfazer em Configurações, Geral.");

    expect(render(commandRequest("code.approval.code"))).toContain("Sempre permitir rodar código");
    expect(render(commandRequest("code.approval.packagesAndCode"))).toContain(
      "Sempre permitir instalar pacotes e rodar código",
    );
    expect(render(commandRequest("code.approval.site", { site: "api.northwind.example" }))).toContain(
      "Sempre permitir api.northwind.example",
    );
  });

  it("says the company asks every time when the card offers only once", () => {
    const html = render({
      ...commandRequest("code.approval.network"),
      sessionAllowed: false,
      alwaysAllowed: false,
    });
    expect(html).not.toContain('data-el="allow-always"');
    expect(html).toContain("A empresa pede ok toda vez para isto.");
  });
});

describe("the card that asks to use a connector tool", () => {
  it("offers always allow for that tool, also when the company asks before writes", () => {
    const html = render({
      ...commandRequest("unused"),
      kind: "tool",
      title: "Northwind Hub · Search memory",
      message: null,
      detail: '{ "query": "paying family" }',
      source: "Northwind Hub",
    });
    expect(html).toContain("Northwind Hub · Search memory");
    expect(html).toContain('data-el="allow-always"');
    expect(html).toContain("Sempre permitir esta ferramenta");
    expect(html).toContain("Para de perguntar por esta ferramenta, em qualquer conversa.");
  });

  it("keeps a tool the company set to ask once-only", () => {
    const html = render({
      ...commandRequest("unused"),
      kind: "tool",
      title: "Northwind Hub · create ticket",
      message: null,
      sessionAllowed: false,
      alwaysAllowed: false,
    });
    expect(html).not.toContain('data-el="allow-always"');
    expect(html).not.toContain('data-el="allow-session"');
  });
});

describe("the always choice on a card that is not a connector tool", () => {
  it("says always allow without calling the action a tool", () => {
    const html = render({ ...commandRequest("code.approval.command"), kind: "command" });
    expect(html).toContain("Sempre permitir</button>");
    expect(html).not.toContain("Sempre permitir esta ferramenta");
  });
});
