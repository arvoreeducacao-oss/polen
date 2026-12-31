import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Memory } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { personalizeKeys } from "../../screens/personalize/api.ts";
import { memoryFacts, scopeChoices } from "../../screens/personalize/memory/scopes.ts";
import { PhoneMemoryScreen } from "./memory-screen.tsx";

function memory(overrides: Partial<Memory> = {}): Memory {
  return {
    id: "memory_1",
    text: "Prefers morning flights",
    scope: "everywhere",
    projectId: null,
    source: "manual",
    conversationId: null,
    topic: null,
    layer: "core",
    evidence: [],
    checkedAt: null,
    createdAt: "2026-03-01T09:00:00.000Z",
    updatedAt: "2026-03-01T09:00:00.000Z",
    ...overrides,
  };
}

function render(memories: Memory[] | null, enabled = true): string {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  if (memories)
    client.setQueryData(personalizeKeys.memory, { memories, preferences: { enabled, searchHistory: true } });
  else
    client
      .getQueryCache()
      .build(client, { queryKey: personalizeKeys.memory })
      .setState({ status: "error", error: new Error("no answer"), fetchStatus: "idle" });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/settings/memory"]}>
        <I18nProvider locale="en">
          <PhoneMemoryScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the memory on the phone", () => {
  it("says where each item came from and where it applies", () => {
    expect(memoryFacts(memory())).toEqual(["memory.scopeEverywhere"]);
    expect(memoryFacts(memory({ source: "agent" }))).toEqual(["memory.fromAgent"]);
    expect(memoryFacts(memory({ source: "agent", layer: "pending", scope: "code" }))).toEqual([
      "memory.pending",
      "memory.scopeCode",
    ]);
  });

  it("offers the project only to what already belongs to one", () => {
    expect(scopeChoices(null)).toEqual(["everywhere", "code"]);
    expect(scopeChoices(memory({ scope: "project" }))).toContain("project");
  });

  it("lists what is kept, with the two switches above and the other ways in below", () => {
    const html = render([memory(), memory({ id: "memory_2", text: "Writes short mail", source: "agent" })]);
    expect(html.match(/role="switch" aria-checked="true"/g)).toHaveLength(2);
    expect(html).toContain("Prefers morning flights");
    expect(html).toContain("Learned by your agent");
    expect(html.indexOf("Writes short mail")).toBeLessThan(html.indexOf('href="/import"'));
    expect(html).toContain("download");
  });

  it("says that it is off and keeps the list", () => {
    const html = render([memory()], false);
    expect(html).toContain("Memory is off");
    expect(html).toContain("Prefers morning flights");
  });

  it("has words for an empty memory and for one that did not load", () => {
    expect(render([])).toContain("Nothing yet");
    const failed = render(null);
    expect(failed).toContain("The memory did not open");
    expect(failed).toContain("Try again");
  });
});
