import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { PinnedProjectRows } from "./sidebar-parts.tsx";

const projects = [
  { id: "project_1", name: "Northwind launch", pinned: true },
  { id: "project_2", name: "Hiring", pinned: true },
];

function render(locale: "en" | "pt-BR", options: { activeId?: string } = {}): string {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <MemoryRouter>
        <PinnedProjectRows projects={projects} activeId={options.activeId ?? null} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("pinned projects in the sidebar", () => {
  it("lists each pinned project as a link with an icon that says it is a project", () => {
    const html = render("en");
    expect(html.match(/data-el="pinned-project"/g)).toHaveLength(2);
    expect(html).toContain('href="/projects/project_1"');
    expect(html).toContain("Northwind launch");
    expect(html.match(/class="files-type project" role="img" aria-label="Project"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="More actions: Hiring"');
  });

  it("names the icon and the menu button in Portuguese", () => {
    const html = render("pt-BR");
    expect(html).toContain('aria-label="Projeto"');
    expect(html).toContain('aria-label="Mais ações: Hiring"');
  });

  it("marks the open project and gives every project a closed menu", () => {
    const html = render("en", { activeId: "project_2" });
    expect(html.match(/class="rec-row on"/g)).toHaveLength(1);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html.match(/aria-haspopup="menu" aria-expanded="false"/g)).toHaveLength(2);
  });

  it("draws nothing when no project is pinned", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <MemoryRouter>
          <PinnedProjectRows projects={[]} activeId={null} />
        </MemoryRouter>
      </I18nProvider>,
    );
    expect(html).toBe("");
  });
});
