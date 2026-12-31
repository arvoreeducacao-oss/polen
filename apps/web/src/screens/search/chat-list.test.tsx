import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Conversation } from "@polen/shared";
import type { Locale } from "@polen/shared/i18n";
import { I18nProvider } from "../../lib/i18n.tsx";
import { keys, listedChatsLimit } from "../../lib/queries.ts";
import { SearchScreen } from "./search-screen.tsx";

function chat(id: string, title: string, pinned = false): Conversation {
  return {
    id,
    title,
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
    pinned,
    incognito: false,
    archivedAt: null,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
  };
}

function render(path: string, conversations: Conversation[] | null, locale: Locale = "en"): string {
  const client = new QueryClient();
  if (conversations) client.setQueryData(keys.conversations("listed"), conversations);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <I18nProvider locale={locale}>
        <MemoryRouter initialEntries={[path]}>
          <SearchScreen />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const chatsPath = "/search?kind=conversation";

describe("the chats screen before the person types", () => {
  it("lists the chats in the order they came, with a link and the pin", () => {
    const html = render(chatsPath, [chat("chat_1", "Welcome visit", true), chat("chat_2", "Budget review")]);
    expect(html).toContain('href="/c/chat_1"');
    expect(html).toContain('href="/c/chat_2"');
    expect(html.indexOf("Welcome visit")).toBeLessThan(html.indexOf("Budget review"));
    expect(html.match(/aria-label="Pinned"/g)).toHaveLength(1);
    expect(html).not.toContain("Type to search");
  });

  it("gives every chat the same ⋯ menu as the sidebar", () => {
    const html = render(chatsPath, [chat("chat_1", "Welcome visit"), chat("chat_2", "Budget review")]);
    expect(html.match(/aria-label="Chat actions"/g)).toHaveLength(2);
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(2);
  });

  it("says there are no chats yet and how to start one", () => {
    const html = render(chatsPath, [], "pt-BR");
    expect(html).toContain("Nenhuma conversa ainda");
    expect(html).toContain("“Nova conversa”");
  });

  it("shows the loading state while the chats arrive", () => {
    expect(render(chatsPath, null)).toContain("loading-state");
  });

  it("points to the search only when the list is full", () => {
    const full = Array.from({ length: listedChatsLimit }, (_, index) => chat(`chat_${index}`, `Chat ${index}`));
    expect(render(chatsPath, full)).toContain("Search to find older ones");
    expect(render(chatsPath, full.slice(1))).not.toContain("Search to find older ones");
  });

  it("keeps the typing hint on the search screen", () => {
    const html = render("/search", [chat("chat_1", "Welcome visit")]);
    expect(html).toContain("Type to search");
    expect(html).not.toContain("Welcome visit");
  });
});
