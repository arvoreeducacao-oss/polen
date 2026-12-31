import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AgentComputerAnswer,
  AgentApiKey,
  AgentWebhook,
  AgentWhatsapp,
  CompanyAgent,
  DriveItem,
  ManagedCompanyConnector,
  MyCompany,
  MyCompanyAgent,
} from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { companyKeys } from "../company/api.ts";
import { driveKeys } from "../drive/api.ts";
import { AgentDetailLayout, AgentRoute } from "./agent-frame.tsx";
import { AgentPage } from "./agent-page.tsx";
import { AgentsScreen } from "./agents-screen.tsx";
import { agentKeys, agentPlaceKeys } from "./api.ts";
import { AgentConnectorsScreen } from "./connectors-screen.tsx";
import { AgentHistoryScreen } from "./history-screen.tsx";
import { AgentPeopleScreen } from "./people-screen.tsx";
import { AgentPromptScreen } from "./prompt-screen.tsx";

const origin = "https://pollen.northwind.example.com";

const techRequests: CompanyAgent = {
  id: "agt-tech-requests",
  slug: "tech-requests",
  name: "Tech requests",
  description: "Investigates, fixes and follows through to the deploy",
  instructions: "## Who you are\nThe tech requests agent.",
  status: "active",
  dailyCapMicros: 20_000_000,
  email: "tech-requests@agents.northwind.example.com",
  members: [
    { email: "davi.rocha@northwind.example.com", role: "owner", name: null },
    { email: "iara.teles@northwind.example.com", role: "operator", name: null },
  ],
  groups: [{ id: "grp-engineering", name: "Engineering" }],
  skills: [
    { id: "skl-writing", name: "Northwind writing style", description: "Plain words and short sentences" },
    { id: "skl-onboarding", name: "New account", description: "Steps for the account and the laptop" },
  ],
  policy: { browser: true, commands: true, reads: "allowed", writes: "allowed" },
  connectionId: null,
  modelId: null,
  todaySpendMicros: 3_800_000,
  places: {
    slackChannels: [{ channelId: "C0TECHREQ", name: "tech-requests", mode: "all", enabled: true }],
    api: { keys: 1 },
    webhook: {
      url: "https://hooks.northwind.example.com/tech",
      lastStatus: "200",
      lastDeliveryAt: "2026-11-29T10:00:00.000Z",
    },
    whatsapp: {
      displayPhone: "+1 555 0100",
      enabled: true,
      anyone: false,
      allowedSenders: 3,
      lastInboundAt: null,
      lastError: null,
    },
  },
  createdAt: "2026-11-20T13:00:00.000Z",
  updatedAt: "2026-11-20T13:00:00.000Z",
};

const radar: CompanyAgent = {
  ...techRequests,
  id: "agt-competitor-radar",
  slug: "competitor-radar",
  name: "Competitor radar",
  description: "Every Friday, what changed at competitors",
  instructions: "",
  status: "paused",
  members: [{ email: "caio.mendes@northwind.example.com", role: "owner", name: null }],
  groups: [],
  skills: [],
  todaySpendMicros: 0,
  places: { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
};

const company = {
  person: { id: "per-iara00", name: "Iara Teles", email: "iara.teles@northwind.example.com", role: "admin" },
} as MyCompany;

const member = {
  person: { id: "per-iara00", name: "Iara Teles", email: "iara.teles@northwind.example.com", role: "member" },
} as MyCompany;

const mine: MyCompanyAgent[] = [{ ...techRequests, instructions: null, myRole: "operator" }];
const editing: MyCompanyAgent[] = [{ ...techRequests, myRole: "editor" }];

const apiKey: AgentApiKey = {
  id: "key-1",
  name: "Orders system",
  prefix: "pk_live_ab12",
  createdBy: null,
  createdAt: "2026-11-25T10:00:00.000Z",
  lastUsedAt: null,
  revokedAt: null,
};

const webhook: AgentWebhook = {
  url: "https://hooks.northwind.example.com/tech",
  events: ["answer.done"],
  format: "standard",
  hasSecret: true,
  lastStatus: "200",
  lastDeliveryAt: "2026-11-29T10:00:00.000Z",
};

const whatsapp: AgentWhatsapp = {
  phoneNumberId: "1055550100",
  displayPhone: "+1 555 0100",
  hasAccessToken: true,
  hasAppSecret: true,
  enabled: true,
  anyone: false,
  allowedSenders: ["+15550100"],
  webhookUrl: `${origin}/gateway/org/whatsapp/tech-requests`,
  verifyToken: "verify-token-example",
  lastInboundAt: null,
  lastError: null,
};

const hub: ManagedCompanyConnector = {
  id: "address-northwind-hub",
  name: "Northwind Hub",
  url: "http://hub.northwind.svc:8080/mcp",
  catalogId: null,
  identity: "polen",
  audienceClaim: null,
  audience: { everyone: true },
  agentIds: [techRequests.id],
  hasSecret: false,
  tools: [
    { name: "search_customers", title: "Search customers", readOnly: true, destructive: false },
    { name: "create_ticket", title: "Create a ticket", readOnly: false, destructive: false },
    { name: "refund_invoice", title: "Refund an invoice", readOnly: false, destructive: true },
  ],
  toolRules: { create_ticket: "ask" },
  toolKinds: { search_customers: "read", create_ticket: "write", refund_invoice: "write" },
  pendingTools: [],
  toolsListedAt: "2026-11-20T13:00:00.000Z",
  addedAt: "2026-11-20T13:00:00.000Z",
};

const ordersApi: ManagedCompanyConnector = {
  ...hub,
  id: "address-orders-api",
  name: "Orders",
  url: "https://orders.northwind.example.com",
  kind: "http_api",
  tools: [{ name: "find_order", title: "find order", readOnly: true, destructive: false }],
  toolRules: {},
  toolKinds: { find_order: "read" },
};

type Seed = {
  connectors?: ManagedCompanyConnector[];
  agents?: CompanyAgent[];
  keys?: AgentApiKey[];
  computer?: AgentComputerAnswer;
  folders?: DriveItem[];
};

const computerAnswer: AgentComputerAnswer = {
  computer: { imageKey: "requests", diskGi: 50, networkProfile: "reports-db", identityAudiences: ["vault", "tickets"] },
  choices: { images: ["requests"], networkProfiles: ["reports-db"], defaultDiskGi: 20, maxDiskGi: 500 },
};

function render(
  path: string,
  locale: "en" | "pt-BR" = "pt-BR",
  as: "admin" | "member" | "editor" = "admin",
  seed: Seed = {},
): string {
  const client = new QueryClient();
  const agents = seed.agents ?? [techRequests, radar];
  for (const folder of seed.folders ?? []) client.setQueryData(driveKeys.item(folder.id), folder);
  if (as === "admin") {
    client.setQueryData(companyKeys.me, company);
    client.setQueryData(agentKeys.all, agents);
    client.setQueryData(companyKeys.managedConnectors, seed.connectors ?? []);
    client.setQueryData(agentPlaceKeys.keys(techRequests.id), seed.keys ?? [apiKey]);
    client.setQueryData(agentPlaceKeys.webhook(techRequests.id), webhook);
    client.setQueryData(agentPlaceKeys.whatsapp(techRequests.id), whatsapp);
    client.setQueryData(agentPlaceKeys.computer(techRequests.id), seed.computer ?? computerAnswer);
  } else {
    client.setQueryData(companyKeys.me, member);
    client.setQueryData(agentKeys.mine, as === "editor" ? editing : mine);
    client.setQueryData(agentPlaceKeys.keys(techRequests.id), seed.keys ?? [apiKey]);
    client.setQueryData(agentPlaceKeys.webhook(techRequests.id), webhook);
    client.setQueryData(agentPlaceKeys.whatsapp(techRequests.id), whatsapp);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale={locale}>
          <Routes>
            <Route path="/agents/company" element={<AgentsScreen />} />
            <Route path="/agents/:slug" element={<AgentRoute />}>
              <Route index element={<AgentPage />} />
              <Route element={<AgentDetailLayout />}>
                <Route path="prompt" element={<AgentPromptScreen />} />
                <Route path="people" element={<AgentPeopleScreen />} />
                <Route path="connectors" element={<AgentConnectorsScreen />} />
                <Route path="history" element={<AgentHistoryScreen />} />
              </Route>
            </Route>
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("window", { location: { origin } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the agents list", () => {
  it("shows every agent with where it answers, its owner and today's spend", () => {
    const html = render("/agents/company");
    expect(html).toContain(">Agentes da empresa<");
    expect(html).toContain("Todos<small>2</small>");
    expect(html).toContain("Que eu cuido<small>1</small>");
    expect(html).not.toContain("Meus pedidos");
    expect(html).toContain("Onde responde");
    expect(html).toContain('href="/agents/tech-requests"');
    expect(html).toContain("#tech-requests");
    expect(html).toContain("WhatsApp");
    expect(html).toContain(">API<");
    expect(html).toContain(">Davi Rocha<");
    expect(html).toMatch(/\$\s?3,80 de \$\s?20 em IA/);
    expect(html).toContain(">Pausado<");
    expect(html).toContain("Em lugar nenhum ainda");
    expect(html).not.toContain("sem fila");
  });

  it("keeps only the agents the person is on in the second tab", () => {
    const html = render("/agents/company?tab=mine", "en");
    expect(html).toContain(">Tech requests");
    expect(html).not.toContain(">Competitor radar");
  });

  it("shows the empty state when the company has no agent", () => {
    const html = render("/agents/company", "en", "admin", { agents: [] });
    expect(html).toContain("No agents yet");
    expect(html).toContain("New agent");
  });
});

describe("an agent page", () => {
  it("has the top bar and the hero", () => {
    const html = render("/agents/tech-requests");
    expect(html).toContain('href="/agents/company"');
    expect(html).toContain(">Tech requests</h1>");
    expect(html).toContain("Investigates, fixes and follows through to the deploy");
    expect(html).toMatch(/Até \$\s?20 por dia/);
    expect(html).toContain("Davi Rocha");
    expect(html).toContain("Situação de Tech requests");
    expect(html).not.toContain("Quadro");
    expect(html).not.toContain("Meus pedidos");
  });

  it("shows the eight sections on one page", () => {
    const html = render("/agents/tech-requests");
    for (const label of [
      "Prompt",
      "Skills",
      "Pasta do Drive",
      "Conectores",
      "Onde ele responde",
      "API e webhook",
      "Pessoas",
      "Computador e IA",
    ])
      expect(html).toContain(`>${label}</h2>`);
  });

  it("shows the prompt with its size and a way to edit it", () => {
    const html = render("/agents/tech-requests", "en");
    expect(html).toContain("## Who you are");
    expect(html).toMatch(/Saved · 39 of 32[.,]000/);
    expect(html).toContain('href="/agents/tech-requests/prompt"');
  });

  it("shows the team folder the agent reads, or how to choose one", () => {
    const folder = {
      id: "fold_support_0001",
      kind: "folder",
      title: "Support answers",
      parentId: null,
      ownerId: null,
      ownerName: null,
      teamFolder: true,
      currentVersion: 1,
      access: { owner: false, role: "editor" },
      starred: false,
      createdAt: "2026-11-20T13:00:00.000Z",
      updatedAt: "2026-11-20T13:00:00.000Z",
      trashedAt: null,
    } as DriveItem;
    const reading = { ...techRequests, driveFolderId: folder.id };
    const html = render("/agents/tech-requests", "en", "admin", { agents: [reading, radar], folders: [folder] });
    expect(html).toContain('href="/drive/f/fold_support_0001"');
    expect(html).toContain(">Support answers<");
    expect(html).toContain("Read only. An edit counts from the agent&#x27;s next answer.");
    expect(html).toContain(">Change folder<");
    const empty = render("/agents/competitor-radar", "en");
    expect(empty).toContain("No Drive folder yet");
    expect(empty).toContain(">Choose folder<");
  });

  it("lists the skills linked to the agent", () => {
    const html = render("/agents/tech-requests", "en");
    expect(html).toContain("Northwind writing style");
    expect(html).toContain("Plain words and short sentences");
    expect(html).toContain("New account");
    const empty = render("/agents/competitor-radar", "en");
    expect(empty).toContain("No skills linked yet");
  });

  it("lets an admin pick the computer's programs, network, disk and identity, below the connectors", () => {
    const html = render("/agents/tech-requests", "pt-BR");
    expect(html.indexOf("Conectar uma API de fora")).toBeLessThan(html.indexOf(">Programas<"));
    expect(html).toContain('aria-label="Programas do Tech requests"');
    expect(html).toContain(">requests<");
    expect(html).toContain(">reports-db<");
    expect(html).toContain(">50 GB<");
    expect(html).toContain("Só aumenta, nunca diminui");
    expect(html).toContain('aria-label="Remover vault"');
    expect(html).toContain('aria-label="Remover tickets"');
  });

  it("shows the defaults when the chart lists no choices", () => {
    const html = render("/agents/tech-requests", "en", "admin", {
      computer: {
        computer: { imageKey: null, diskGi: null, networkProfile: null, identityAudiences: [] },
        choices: { images: [], networkProfiles: [], defaultDiskGi: 20, maxDiskGi: 500 },
      },
    });
    expect(html).toContain(">Default<");
    expect(html).toContain(">Internet only<");
    expect(html).toContain(">Default · 20 GB<");
  });

  it("lists each connector with its tally, and offers the outside API", () => {
    const html = render("/agents/tech-requests", "en", "admin", { connectors: [hub, ordersApi] });
    expect(html).toContain("Northwind Hub");
    expect(html).toContain("2 can");
    expect(html).toContain("1 never");
    expect(html).toContain("Orders");
    expect(html).toContain('href="/agents/tech-requests/connectors"');
    expect(html).toContain("Connect an outside API");
  });

  it("shows where the agent answers, with the channels, WhatsApp and what is not built yet", () => {
    const html = render("/agents/tech-requests", "en");
    expect(html).toContain("#tech-requests");
    expect(html).toContain("every message");
    expect(html).toContain("+1 555 0100");
    expect(html).toContain("Direct message on Slack");
    expect(html.match(/Soon/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("Link another channel");
  });

  it("shows the API endpoint, the keys and the webhook", () => {
    const html = render("/agents/tech-requests", "en");
    expect(html).toContain(`${origin}/gateway/org/v1`);
    expect(html).toContain(`POST ${origin}/gateway/org/v1/responses`);
    expect(html).toContain("tech-requests");
    expect(html).toContain("Orders system");
    expect(html).toContain("pk_live_ab12");
    expect(html).toContain("Never used");
    expect(html).toContain("https://hooks.northwind.example.com/tech");
    expect(html).toContain("Create key");
    expect(html).toContain("Test");
  });

  it("shows the webhook as not set up for an agent without one", () => {
    const html = render("/agents/competitor-radar", "en");
    expect(html).toContain("Not set up");
  });

  it("lists the people with their roles and the browser switch", () => {
    const html = render("/agents/tech-requests");
    expect(html).toContain("Davi Rocha");
    expect(html).toContain("Engineering");
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="Navegador do Tech requests"/);
    expect(html).not.toContain("fila");
  });

  it("says when the address leads nowhere", () => {
    expect(render("/agents/missing", "en")).toContain("This agent is not here");
  });

  it("says the agent is paused", () => {
    expect(render("/agents/competitor-radar")).toContain("Este agente está pausado");
  });
});

describe("the detail pages", () => {
  it("opens the prompt editor with what the agent has today and a way back", () => {
    const html = render("/agents/tech-requests/prompt", "en");
    expect(html).toContain("## Who you are");
    expect(html).toContain("Saved");
    expect(html).toContain('href="/agents/tech-requests"');
  });

  it("lists the people with their roles", () => {
    const html = render("/agents/tech-requests/people");
    expect(html).toContain("davi.rocha@northwind.example.com");
    expect(html).toContain(">Dono<");
    expect(html).toContain(">Atende<");
    expect(html).toContain("Responde pelo agente; muda prompt, skills, onde ele responde e o modelo, e pausa o agente");
  });

  it("shows spend and the limit, without any request list", () => {
    const html = render("/agents/tech-requests/history", "en");
    expect(html).toContain("Spent today");
    expect(html).toContain("Daily limit");
    expect(html).toContain('href="/agents/tech-requests"');
  });
});

describe("a person on an agent's team who is not an admin", () => {
  it("sees only their agents, without the All tab or a way to create one", () => {
    const html = render("/agents/company", "pt-BR", "member");
    expect(html).toContain("Que eu cuido<small>1</small>");
    expect(html).not.toContain(">Todos<");
    expect(html).not.toContain("Novo agente");
    expect(html).toContain('href="/agents/tech-requests"');
    expect(html).not.toContain("competitor-radar");
  });

  it("opens the agent read-only, without the prompt text or the controls", () => {
    const html = render("/agents/tech-requests", "pt-BR", "member");
    expect(html).toContain("Quem muda o agente é o dono, quem edita e o admin da empresa.");
    expect(html).toContain("Só o dono, quem edita e o admin da empresa veem o prompt");
    expect(html).not.toContain("## Who you are");
    expect(html).toMatch(/aria-label="Situação de Tech requests"[^>]*disabled/);
    expect(html).not.toContain("Criar chave");
    expect(html).not.toContain("Conectar uma API de fora");
    expect(html).not.toContain("Ligar outro canal");
    expect(html).not.toContain(">Programas<");
    expect(html).not.toContain(">Identidade<");
    expect(html).toContain("Nenhuma pasta do Drive ainda");
    expect(html).not.toContain(">Escolher pasta<");
  });

  it("lists the team without the controls to change it", () => {
    const html = render("/agents/tech-requests/people", "pt-BR", "member");
    expect(html).toContain("davi.rocha@northwind.example.com");
    expect(html).toContain('<span class="ag-role-text">Atende</span>');
    expect(html).not.toContain("Adicionar pessoa");
    expect(html).not.toContain(">Mudar<");
  });
});

describe("an agent's editor who is not an admin", () => {
  it("changes the prompt, status, skills and where it answers, and only reads the rest", () => {
    const html = render("/agents/tech-requests", "pt-BR", "editor");
    expect(html).toContain(
      "Você muda o prompt, as skills, a pasta do Drive, onde ele responde e o modelo, e pode pausá-lo.",
    );
    expect(html).toContain("## Who you are");
    expect(html).toContain('href="/agents/tech-requests/prompt"');
    expect(html).not.toMatch(/aria-label="Situação de Tech requests"[^>]*disabled/);
    expect(html).toContain('aria-label="Opções de Northwind writing style"');
    expect(html).toContain("Criar chave");
    expect(html).toContain(">Escolher pasta<");
    expect(html).toContain("Ligar outro canal");
    expect(html).toContain("Por enquanto, a lista de conectores aparece só para admin da empresa.");
    expect(html).not.toContain("Conectar uma API de fora");
    expect(html).not.toContain(">Programas<");
    expect(html).not.toContain(">Identidade<");
    expect(html).toMatch(/aria-label="Navegador do Tech requests"[^>]*disabled/);
    expect(html).not.toContain("Adicionar pessoa");
  });

  it("opens the prompt editor", () => {
    const html = render("/agents/tech-requests/prompt", "en", "editor");
    expect(html).toContain("<textarea");
    expect(html).toContain("## Who you are");
  });

  it("sees today's spend without the daily limit form, and the team without controls", () => {
    expect(render("/agents/tech-requests/history", "en", "editor")).not.toContain("Daily limit");
    const people = render("/agents/tech-requests/people", "pt-BR", "editor");
    expect(people).not.toContain("Adicionar pessoa");
    expect(people).not.toContain(">Mudar<");
  });
});

describe("the connectors of an agent", () => {
  it("offers each tool only as allowed or never, and counts them the same way", () => {
    const html = render("/agents/tech-requests/connectors", "pt-BR", "admin", { connectors: [hub] });
    expect(html).toContain(">Pode<");
    expect(html).toContain(">Nunca<");
    expect(html).not.toContain("Pede aprovação");
    expect(html).not.toContain("Sozinho");
    expect(html).toContain("2 pode");
    expect(html).toContain("1 nunca");
    expect(html.match(/role="radio"/g)).toHaveLength(10);
  });

  it("uses the english names", () => {
    const html = render("/agents/tech-requests/connectors", "en", "admin", { connectors: [hub] });
    expect(html).toContain(">Allowed<");
    expect(html).toContain(">Never<");
    expect(html).toContain("2 allowed");
    expect(html).not.toContain("Asks first");
  });
});
