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
  it("lists the pinned chats first, then the others by date, with a link and the pin", () => {
    const html = render(chatsPath, [chat("chat_1", "Welcome visit", true), chat("chat_2", "Budget review")]);
    expect(html).toContain('href="/c/chat_1"');
    expect(html).toContain('href="/c/chat_2"');
    expect(html.indexOf("Welcome visit")).toBeLessThan(html.indexOf("Budget review"));
    expect(html.match(/aria-label="Pinned"/g)).toHaveLength(1);
    expect(html.indexOf(">Pinned</h2>")).toBeLessThan(html.indexOf("Welcome visit"));
    expect(html.match(/<h2/g)).toHaveLength(2);
    expect(html.lastIndexOf("<h2")).toBeGreaterThan(html.indexOf("Welcome visit"));
    expect(html).not.toContain("Type to search");
  });

  it("gives every chat the same ⋯ menu as the sidebar", () => {
    const html = render(chatsPath, [chat("chat_1", "Welcome visit"), chat("chat_2", "Budget review")]);
    expect(html.match(/aria-label="Chat actions"/g)).toHaveLength(2);
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(2);
  });

  it("gives every group of rows a named list", () => {
    const html = render(chatsPath, [chat("chat_1", "Welcome visit", true), chat("chat_2", "Budget review")]);
    const names = [...html.matchAll(/role="list" aria-labelledby="([^"]+)"/g)].map((match) => match[1]);
    expect(names).toHaveLength(2);
    for (const name of names) expect(html).toContain(`<h2 id="${name}"`);
    expect(html.match(/role="listitem"/g)).toHaveLength(2);
  });

  it("says there are no chats yet and how to start one", () => {
    const html = render(chatsPath, [], "pt-BR");
    expect(html).toContain("Nenhuma conversa ainda");
    expect(html).toContain("“Nova conversa”");
  });

  it("shows the shape of the rows while the chats arrive", () => {
    const html = render(chatsPath, null);
    expect(html).toContain("search-row skeleton-row");
    expect(html).toContain("Loading");
  });

  it("points to the search only when the list is full", () => {
    const full = Array.from({ length: listedChatsLimit }, (_, index) => chat(`chat_${index}`, `Chat ${index}`));
    expect(render(chatsPath, full)).toContain("Search to find older ones");
    expect(render(chatsPath, full.slice(1))).not.toContain("Search to find older ones");
  });

  it("shows what is recent on the search screen, and how to search when nothing is", () => {
    const html = render("/search", [chat("chat_1", "Welcome visit")]);
    expect(html).toContain('href="/c/chat_1"');
    expect(html).not.toContain("Type to search");
    expect(render("/search", [])).toContain("Type to search");
  });

  it("says which keys move through the list", () => {
    const html = render("/search", []);
    expect(html).toContain("choose");
    expect(html).toContain("open");
    expect(html).toContain("clear");
  });
});
