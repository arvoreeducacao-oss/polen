import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyAgent, MyCompany, MyCompanyAgent } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { AgentDetailLayout, AgentRoute } from "../../screens/agents/agent-frame.tsx";
import { AgentPage } from "../../screens/agents/agent-page.tsx";
import { agentKeys } from "../../screens/agents/api.ts";
import { AgentHistoryScreen } from "../../screens/agents/history-screen.tsx";
import { companyKeys } from "../../screens/company/api.ts";
import { AgentPartRoute } from "./agent-part-screen.tsx";
import { PhoneAgentsScreen } from "./agents-screen.tsx";
import { agentParts } from "./parts.ts";

vi.mock("../phone-screens.ts", async (original) => ({
  ...(await original<object>()),
  usePhoneScreens: () => true,
}));

const requests: CompanyAgent = {
  id: "agt-requests",
  slug: "requests",
  name: "Requests",
  description: "Answers what the company asks",
  instructions: "## Who you are\nThe requests agent.",
  status: "active",
  dailyCapMicros: 20_000_000,
  email: "requests@agents.northwind.example.com",
  members: [
    { email: "davi.rocha@northwind.example.com", role: "owner", name: null },
    { email: "iara.teles@northwind.example.com", role: "operator", name: null },
  ],
  groups: [],
  skills: [{ id: "skl-writing", name: "Northwind writing style", description: "Plain words" }],
  policy: { browser: true, commands: true, reads: "allowed", writes: "allowed" },
  connectionId: null,
  modelId: null,
  todaySpendMicros: 3_800_000,
  places: {
    slackChannels: [{ channelId: "C0REQUESTS", name: "requests", mode: "all", enabled: true }],
    api: { keys: 1 },
    webhook: null,
    whatsapp: null,
  },
  createdAt: "2026-11-20T13:00:00.000Z",
  updatedAt: "2026-11-20T13:00:00.000Z",
};

const radar: CompanyAgent = {
  ...requests,
  id: "agt-radar",
  slug: "radar",
  name: "Radar",
  status: "paused",
  members: [],
  skills: [],
  todaySpendMicros: 0,
  places: { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
};

const asked = (role: "admin" | "member") =>
  ({
    person: { id: "per-iara00", name: "Iara Teles", email: "iara.teles@northwind.example.com", role },
  }) as MyCompany;

function render(path: string, role: "admin" | "member" = "admin", agents: CompanyAgent[] = [requests, radar]): string {
  const client = new QueryClient();
  client.setQueryData(companyKeys.me, asked(role));
  if (role === "admin") {
    client.setQueryData(agentKeys.all, agents);
    client.setQueryData(companyKeys.managedConnectors, []);
  } else {
    const mine: MyCompanyAgent[] = [{ ...requests, instructions: null, myRole: "operator" }];
    client.setQueryData(agentKeys.mine, mine);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <Routes>
            <Route path="/agents/company" element={<PhoneAgentsScreen />} />
            <Route path="/agents/:slug" element={<AgentRoute />}>
              <Route index element={<AgentPage />} />
              {agentParts.map((part) => (
                <Route key={part} path={part} element={<AgentPartRoute part={part} />} />
              ))}
              <Route element={<AgentDetailLayout />}>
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
  vi.stubGlobal("window", { location: { origin: "https://pollen.northwind.example.com" } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the company agents on the phone", () => {
  it("lists every agent with where it answers and whether it works", () => {
    const html = render("/agents/company");
    expect(html).toContain('href="/agents/requests"');
    expect(html).toContain("#requests");
    expect(html).toContain("Nowhere yet");
    expect(html).toContain('data-state="active">Active<');
    expect(html).toContain('data-state="paused">Paused<');
    expect(html).toContain('aria-label="New agent"');
  });

  it("shows who is on a team only their agents, with no way to create one", () => {
    const html = render("/agents/company", "member");
    expect(html).toContain('href="/agents/requests"');
    expect(html).not.toContain("Radar");
    expect(html).not.toContain("New agent");
    expect(html).not.toContain("Which agents to show");
  });

  it("offers the first agent when the company has none", () => {
    expect(render("/agents/company", "admin", [])).toContain("No agents yet");
  });
});

describe("one agent on the phone", () => {
  it("says what it does and leads to each part of it", () => {
    const html = render("/agents/requests");
    expect(html).toContain('<h1 class="ph-room-name">Requests</h1>');
    expect(html).toContain('role="switch" aria-checked="true"');
    expect(html).toContain("Davi Rocha");
    for (const part of [...agentParts, "prompt", "history"]) expect(html).toContain(`href="/agents/requests/${part}"`);
  });

  it("explains a pause, and what the person can not change", () => {
    expect(render("/agents/radar")).toContain("This agent is paused.");
    const read = render("/agents/requests", "member");
    expect(read).toContain("You&#x27;re on this agent&#x27;s team.");
    expect(read).toMatch(/role="switch"[^>]*disabled/);
  });

  it("opens a part on its own page, with the way back", () => {
    const html = render("/agents/requests/skills");
    expect(html).toContain('aria-label="Back"');
    expect(html).toContain("Northwind writing style");
    expect(html).not.toContain("Where it answers");
  });

  it("opens the history without the bar of the computer", () => {
    const html = render("/agents/requests/history");
    expect(html).toContain("ph-agent-part");
    expect(html).not.toContain("ag-back");
  });

  it("says when the address leads nowhere", () => {
    const html = render("/agents/nobody");
    expect(html).toContain("This agent is not here");
    expect(html).toContain('href="/agents/company"');
  });
});
