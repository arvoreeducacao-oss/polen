import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { PhoneSearchScreen } from "./search-screen.tsx";

function render(address: string): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[address]}>
        <I18nProvider locale="en">
          <PhoneSearchScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("pulling the search down on the phone", () => {
  it("reads every list again: all the chats, the archived ones and what a search found", () => {
    expect(render("/search?kind=conversation")).toContain('class="ph-pull"');
    expect(render("/search?kind=archived")).toContain('class="ph-pull"');
    expect(render("/search?q=budget")).toContain('class="ph-pull"');
  });

  it("does nothing before there is a list", () => {
    expect(render("/search")).not.toContain('class="ph-pull"');
  });
});
