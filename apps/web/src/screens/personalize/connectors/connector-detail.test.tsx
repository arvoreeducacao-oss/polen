import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Connector } from "@polen/shared";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { ConnectorDetail } from "./connector-detail.tsx";

function connector(overrides: Partial<Connector> = {}): Connector {
  return {
    id: "connector-1",
    name: "Northwind Chat",
    transport: "http",
    url: "https://mcp.example.com/mcp",
    command: null,
    catalogId: null,
    enabled: true,
    status: "ready",
    errorCode: null,
    errorDetail: null,
    signedIn: true,
    hasToken: false,
    envNames: [],
    tools: [
      {
        name: "northwind_send_message",
        title: "Send message",
        description: "Sends a message",
        rule: "ask",
        readOnly: false,
        destructive: false,
      },
      {
        name: "northwind_update_list",
        title: "Update a list",
        description: "Updates a list",
        rule: "ask",
        readOnly: false,
        destructive: true,
      },
    ],
    color: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    companyBlocked: false,
    companyManaged: false,
    ...overrides,
  };
}

function render(value: Connector, locale: "en" | "pt-BR" = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale={locale}>
        <ConnectorDetail connector={value} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("the tools of a connector", () => {
  it("start closed, with the number of tools on the button that opens them", () => {
    const html = render(connector(), "pt-BR");
    expect(html).toMatch(/<button type="button" class="sh connector-tools-toggle" aria-expanded="false">/);
    expect(html).toContain("Ferramentas");
    expect(html).toContain('<span class="connector-tools-count">2</span>');
    expect(html).not.toContain("northwind_send_message");
    expect(html).not.toContain('role="radiogroup"');
  });

  it("keep the waiting message in view while the connector is still connecting", () => {
    const html = render(connector({ status: "checking" }));
    expect(html).not.toContain("connector-tools-toggle");
    expect(html).toContain("Connecting");
  });

  it("say why there is nothing to open when the connector has no tools", () => {
    const html = render(connector({ tools: [] }));
    expect(html).not.toContain("connector-tools-toggle");
    expect(html).toContain("Tools");
  });
});
