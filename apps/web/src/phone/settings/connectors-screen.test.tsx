import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { CatalogConnector, CompanyCalledConnector, Connector } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { personalizeKeys } from "../../screens/personalize/api.ts";
import { connectorSections, PhoneConnectorsScreen } from "./connectors-screen.tsx";

function connector(id: string, overrides: Partial<Connector> = {}): Connector {
  return {
    id,
    name: id,
    transport: "http",
    url: `https://${id}.northwind.example/mcp`,
    command: null,
    catalogId: id,
    enabled: true,
    status: "ready",
    errorCode: null,
    errorDetail: null,
    signedIn: true,
    hasToken: false,
    envNames: [],
    tools: [
      { name: "list_items", title: "List items", description: "", rule: "allow", readOnly: true, destructive: false },
      { name: "drop_item", title: null, description: "", rule: "ask", readOnly: false, destructive: true },
    ],
    color: null,
    createdAt: "2026-03-01T09:00:00.000Z",
    companyBlocked: false,
    companyManaged: false,
    ...overrides,
  };
}

const offer = (id: string): CatalogConnector =>
  ({ id, name: id, transport: "http", url: `https://${id}.northwind.example/mcp` }) as CatalogConnector;
const called: CompanyCalledConnector = {
  id: "called",
  name: "Archive",
  identity: "polen",
  catalogId: null,
  url: null,
};

const data = {
  connectors: [
    connector("Travel"),
    connector("Calendar", { status: "needs_auth", tools: [] }),
    connector("Notes", { companyManaged: true, enabled: false }),
  ],
  company: [called],
  catalog: ["Travel", ...Array.from({ length: 10 }, (_, index) => `Offer ${index}`)].map(offer),
};

function render(path: string, held: unknown = { ...data, canRunCommands: false }): string {
  const client = new QueryClient();
  client.setQueryData(personalizeKeys.connectors, held);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <PhoneConnectorsScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the connectors on the phone", () => {
  it("puts what needs the person first and the company's own in a group", () => {
    const { own, managed, offers } = connectorSections(data);
    expect(own.map(({ id }) => id)).toEqual(["Calendar", "Travel"]);
    expect(managed.map(({ id }) => id)).toEqual(["Notes"]);
    expect(offers.map(({ id }) => id)).not.toContain("Travel");
  });

  it("finds by name in every group", () => {
    const found = connectorSections(data, "offer 3");
    expect(found.offers).toHaveLength(1);
    expect([...found.own, ...found.managed, ...found.called]).toEqual([]);
    expect(connectorSections(data, "archive").called).toEqual([called]);
  });

  it("offers to sign in beside what is broken and a switch beside the rest", () => {
    const html = render("/settings/connectors");
    expect(html).toContain('aria-label="Sign in: Calendar"');
    expect(html).toMatch(/aria-checked="true" aria-label="Use Travel"/);
    expect(html).toMatch(/aria-checked="false" aria-label="Use Notes"/);
    expect(html).toContain("2 tools");
    expect(html).toContain("Archive");
    expect(html).toContain("See all 10");
    expect(html).not.toContain("Offer 9");
  });

  it("opens one with its tools, the rule of each and what can be done with it", () => {
    const html = render("/settings/connectors?selected=Travel");
    expect(html).toContain("List items");
    expect(html).toContain("Can delete or change things");
    expect(html).toContain("Check again");
    expect(html).toContain("Remove");
    expect(html).not.toContain("Add more");
  });

  it("does not offer to remove the one the company added", () => {
    const html = render("/settings/connectors?selected=Notes");
    expect(html).not.toMatch(/>Remove</);
    expect(html).toContain("Your company added this one");
  });

  it("tells when a sign-in did not finish", () => {
    expect(render("/settings/connectors?selected=Calendar&signIn=failed")).toContain("did not finish");
    expect(render("/settings/connectors?signIn=failed")).toContain("did not finish");
  });

  it("has words for no connector at all", () => {
    expect(render("/settings/connectors", { connectors: [], catalog: [], canRunCommands: false })).toContain(
      "No connectors yet",
    );
  });
});
