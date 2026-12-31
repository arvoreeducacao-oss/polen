import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ManagedCompanyConnector } from "@polen/shared";
import { translate, translatePlural, type Locale } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import {
  AddManagedDialog,
  ManagedConnectorsTable,
  OAuthClientReuse,
  oauthClientSources,
  PendingTools,
  failureKey,
  oauthClientOf,
  pendingReason,
  sameSiteClient,
  toolStanding,
  toolSummary,
  toolWrites,
} from "./managed-connectors-section.tsx";

const hub: ManagedCompanyConnector = {
  id: "address-northwind-hub",
  name: "Northwind Hub",
  url: "http://hub.northwind.svc:8080/mcp",
  catalogId: null,
  identity: "polen",
  audienceClaim: null,
  audience: { everyone: true },
  hasSecret: false,
  tools: [
    { name: "search_customers", title: null, readOnly: true, destructive: false },
    { name: "get_invoice", title: null, readOnly: true, destructive: false },
    { name: "create_ticket", title: null, readOnly: false, destructive: false },
    { name: "refund_invoice", title: null, readOnly: false, destructive: true },
  ],
  toolRules: { create_ticket: "ask" },
  toolsListedAt: "2026-11-27T10:00:00.000Z",
  addedAt: "2026-11-24T10:00:00.000Z",
};

const linear: ManagedCompanyConnector = {
  ...hub,
  id: "linear",
  name: "Linear",
  url: "https://mcp.linear.app/mcp",
  catalogId: "linear",
  identity: "person",
  audience: { everyone: false, groupIds: ["grp-engineering"] },
  tools: null,
  toolRules: {},
  toolsListedAt: null,
};

const crm: ManagedCompanyConnector = {
  ...hub,
  id: "hubspot",
  name: "HubSpot",
  url: "https://mcp.hubspot.com/",
  catalogId: "hubspot",
  identity: "shared",
  hasSecret: true,
  tools: [{ name: "search_contacts", title: null, readOnly: true, destructive: false }],
  toolRules: {},
};

const reviewedHub: ManagedCompanyConnector = {
  ...hub,
  tools: [...(hub.tools ?? []), { name: "export_customers", title: null, readOnly: true, destructive: false }],
  toolRules: { create_ticket: "ask", get_invoice: "allowed" },
  toolKinds: { search_customers: "read", create_ticket: "write", refund_invoice: "write" },
  pendingTools: [
    {
      name: "get_invoice",
      title: null,
      readOnly: false,
      destructive: true,
      reviewed: { kind: "read", readOnly: true, destructive: false },
    },
    { name: "export_customers", title: null, readOnly: true, destructive: false, reviewed: null },
  ],
};

function render(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale={locale}>{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

const t = (locale: Locale) => (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate(locale, key, vars);
const plural =
  (locale: Locale) =>
  (key: Parameters<typeof translatePlural>[1], count: number, vars?: Record<string, string | number>) =>
    translatePlural(locale, key, count, vars);

describe("company connectors in the console", () => {
  it("shows who gets each connector, how the person signs in and what the tools may do", () => {
    const html = render(
      <ManagedConnectorsTable
        connectors={[hub, linear, crm]}
        groups={[{ id: "grp-engineering", name: "Engineering" }]}
      />,
      "pt-BR",
    );
    expect(html).toContain("Northwind Hub");
    expect(html).toContain("http://hub.northwind.svc:8080/mcp");
    expect(html).toContain("Identidade do Pólen");
    expect(html).toContain("Conta de cada pessoa");
    expect(html).toContain("Credencial da empresa");
    expect(html).toContain("Engineering");
    expect(html).toContain("do catálogo");
    expect(html).toContain("2 leem");
    expect(html).toContain("1 escreve com ok");
  });

  it("sums up the tools: writing starts at never, and each person's own account has its own tools", () => {
    expect(toolSummary(hub, t("en"), plural("en"))).toEqual(["2 read", "1 writes after an OK"]);
    expect(toolSummary({ ...hub, toolRules: {} }, t("en"), plural("en"))).toEqual(["Only reads", "4 tools"]);
    expect(
      toolSummary(
        { ...hub, toolRules: { create_ticket: "allowed", refund_invoice: "allowed" } },
        t("pt-BR"),
        plural("pt-BR"),
      ),
    ).toEqual(["2 leem", "2 escrevem liberado"]);
    expect(toolSummary(linear, t("pt-BR"), plural("pt-BR"))).toEqual(["As de cada pessoa", "depois do login"]);
    expect(toolSummary({ ...crm, tools: null }, t("en"), plural("en"))[0]).toBe("Not listed yet");
  });

  it("holds new and changed tools apart until the admin reviews them, never as reads", () => {
    const tool = (name: string, readOnly = false) => ({ name, title: null, readOnly, destructive: false });
    expect(toolStanding(reviewedHub, tool("get_invoice", true))).toBe("pending");
    expect(toolWrites(reviewedHub, tool("export_customers", true))).toBe("never");
    expect(toolWrites(reviewedHub, tool("search_customers", true))).toBe("allowed");
    expect(toolStanding({ ...reviewedHub, pendingTools: [] }, tool("constructor", true))).toBe("pending");
    expect(toolWrites({ ...reviewedHub, toolKinds: { constructor: "write" as const } }, tool("constructor"))).toBe(
      "never",
    );
    expect(toolStanding(hub, tool("search_customers", true))).toBe("read");
    expect(toolSummary(reviewedHub, t("en"), plural("en"))).toEqual(["2 to review", "1 reads · 1 writes after an OK"]);
    expect(toolSummary({ ...reviewedHub, toolKinds: {} }, t("pt-BR"), plural("pt-BR"))).toEqual(["5 para revisar", ""]);
    const [changed, added] = reviewedHub.pendingTools ?? [];
    expect(changed && pendingReason(changed, t("en"))).toBe(
      "Reviewed as reading · now says it can delete or overwrite",
    );
    expect(added && pendingReason(added, t("pt-BR"))).toBe("Nova · diz que só lê");

    const table = render(<ManagedConnectorsTable connectors={[reviewedHub]} groups={[]} />);
    expect(table).toContain("2 to review");
    const review = render(<PendingTools connector={reviewedHub} onReviewed={() => undefined} />, "pt-BR");
    expect(review).toContain("2 para revisar");
    expect(review).toContain("get_invoice");
    expect(review).toContain("Revisar export_customers: só lê");
    expect(review).toContain("Revisar export_customers: escreve");
    expect(review).toContain("nunca rodam sem o ok da pessoa");
    const none = render(<PendingTools connector={{ ...reviewedHub, pendingTools: [] }} onReviewed={() => undefined} />);
    expect(none).toContain("Nothing to review.");
  });

  it("offers the three ways to identify the person for a server added by address, recommending the identity", () => {
    const html = render(<AddManagedDialog taken={["linear"]} onClose={() => undefined} onChange={() => undefined} />);
    expect(html).toContain("MCP server by address");
    expect(html).toContain("Pólen identity");
    expect(html).toContain("Recommended");
    expect(html).toContain("Each person&#x27;s own account");
    expect(html).toContain("Company credential");
    expect(html).toContain("Audience in the token");
  });

  it("says when people sign in with the company's OAuth client, and takes the client only when both parts are there", () => {
    const html = render(
      <ManagedConnectorsTable connectors={[{ ...linear, oauthClientId: "9001.42" }]} groups={[]} />,
      "pt-BR",
    );
    expect(html).toContain("Entra com o cliente OAuth da empresa");
    expect(html).not.toContain("9001.42");
    expect(oauthClientOf(" 9001.42 ", " northwind-secret ")).toEqual({
      clientId: "9001.42",
      clientSecret: "northwind-secret",
    });
    expect(oauthClientOf("9001.42", "")).toBeNull();
  });

  it("says when an app each person signs in to also fills widgets", () => {
    const row = (widgetUrl: string | null) =>
      render(<ManagedConnectorsTable connectors={[{ ...linear, widgetUrl }]} groups={[]} />, "pt-BR");
    expect(row("http://requests.northwind.svc:3000/mcp")).toContain("depois do login, e preenche widgets");
    expect(row(null)).not.toContain("preenche widgets");
  });

  it("offers the OAuth client of another company connector, starting from the one on the same site", () => {
    const clients = [
      { id: "address-chat", name: "Northwind Chat", url: "https://mcp.northwind-chat.example/mcp" },
      { id: "address-files", name: "Northwind Files", url: "https://files.northwind.com.br/mcp" },
    ];
    expect(sameSiteClient(clients, "https://mail.northwind.com.br/mcp")?.id).toBe("address-files");
    expect(sameSiteClient(clients, "https://tools.elsewhere.com.br/mcp")).toBeNull();
    expect(sameSiteClient(clients, "")).toBeNull();
    const html = render(
      <OAuthClientReuse clients={clients} value="address-files" onChange={() => undefined} />,
      "pt-BR",
    );
    expect(html).toContain("Usar o mesmo do Northwind Files");
    expect(html).toContain("Usar o mesmo do Northwind Chat");
    expect(html).toContain("Outro cliente");
    expect(html).toContain("Ninguém precisa colar o secret de novo.");
  });

  it("lists each company OAuth client once, under the first connector that uses it", () => {
    const files = {
      ...linear,
      id: "files",
      name: "Northwind Files",
      oauthClientId: "suite.42",
      addedAt: "2026-11-20T10:00:00.000Z",
    };
    const mail = {
      ...linear,
      id: "mail",
      name: "Northwind Mail",
      oauthClientId: "suite.42",
      addedAt: "2026-11-25T10:00:00.000Z",
    };
    const chat = {
      ...linear,
      id: "chat",
      name: "Northwind Chat",
      oauthClientId: "chat.7",
      addedAt: "2026-11-22T10:00:00.000Z",
    };
    const shared = { ...hub, id: "hub", oauthClientId: "hub.1" };
    expect(oauthClientSources([mail, chat, files, shared, linear]).map((source) => source.name)).toEqual([
      "Northwind Files",
      "Northwind Chat",
    ]);
  });

  it("turns server answers into what the admin can fix", () => {
    expect(failureKey(new ApiError(409, "conflict"))).toBe("company.managed.failed.conflict");
    expect(failureKey(new ApiError(403, "forbidden"))).toBe("company.managed.failed.forbidden");
    expect(failureKey(new Error("boom"))).toBe("prefs.saveFailed");
  });
});
