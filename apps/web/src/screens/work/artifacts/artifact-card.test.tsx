import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { translatePlural } from "@polen/shared/i18n";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { ArtifactCard, artifactHref, changeSummary } from "./artifact-card.tsx";

function render(node: ReactNode, locale: "en" | "pt-BR" = "pt-BR", entry = "/c/chat_1"): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry]}>
      <I18nProvider locale={locale}>{node}</I18nProvider>
    </MemoryRouter>,
  );
}

describe("changeSummary", () => {
  it("says in one line what an edit changed, in the person's language", () => {
    const plural = (key: Parameters<typeof translatePlural>[1], count: number) => translatePlural("pt-BR", key, count);
    expect(changeSummary({ unit: "block", changed: 1, added: 2, removed: 0 }, plural)).toBe(
      "1 bloco alterado, 2 blocos adicionados",
    );
    expect(changeSummary({ unit: "cell", changed: 3, added: 0, removed: 1 }, plural)).toBe(
      "3 células alteradas, 1 célula removida",
    );
    expect(changeSummary(null, plural)).toBe("");
  });
});

describe("artifactHref", () => {
  it("can open the panel straight on the changes or on the version list", () => {
    expect(artifactHref("/c/chat_1", "?artifact=art_old&v=1", "art_plan", 2, "changes")).toBe(
      "/c/chat_1?artifact=art_plan&v=2&changes=1",
    );
    expect(artifactHref("/c/chat_1", "?changes=1", "art_plan", 5, "versions")).toBe(
      "/c/chat_1?artifact=art_plan&v=5&versions=1",
    );
    expect(artifactHref("/c/chat_1", "?changes=1&versions=1", "art_plan", 2)).toBe("/c/chat_1?artifact=art_plan&v=2");
  });

  it("opens the latest version when the card of an older message is clicked", () => {
    expect(artifactHref("/c/chat_1", "?artifact=art_plan&v=6&changes=1", "art_plan", 6, "latest")).toBe(
      "/c/chat_1?artifact=art_plan",
    );
  });
});

describe("ArtifactCard", () => {
  it("shows where the file lives next to its version", () => {
    const html = render(
      <ArtifactCard
        artifactId="art_plan"
        version={1}
        title="Launch plan"
        kind="document"
        place={<span className="place-slot">My files</span>}
      />,
      "en",
    );
    expect(html).toContain("place-slot");
  });

  it("shows one card at the final version, with how many edits this answer made", () => {
    const markup = render(
      <ArtifactCard artifactId="art_plan" version={5} title="Revenue forecast" kind="spreadsheet" edits={4} />,
    );
    expect(markup).toContain("Revenue forecast");
    expect(markup).toContain("Planilha, versão 5 · 4 edições nesta resposta");
    expect(markup).toContain('href="/c/chat_1?artifact=art_plan"');
    expect(markup).toContain("Abrir: Revenue forecast");
    expect(markup).not.toContain("Versões");
    expect(markup).not.toContain("artifact-card open");
    expect(markup).not.toContain("Editou");
    expect(markup).not.toContain("Ver o que mudou");
  });

  it("rings the card of the file that is open beside the chat and says so", () => {
    const markup = render(
      <ArtifactCard artifactId="art_plan" version={4} title="Revenue forecast" kind="spreadsheet" />,
      "pt-BR",
      "/c/chat_1?artifact=art_plan&v=4",
    );
    expect(markup).toContain("artifact-card open");
    expect(markup).toContain("Planilha, versão 4 · aberta ao lado");
  });

  it("marks the card that is changing right now", () => {
    const markup = render(
      <ArtifactCard artifactId="art_plan" version={3} title="Revenue forecast" kind="spreadsheet" edits={1} live />,
    );
    expect(markup).toContain("artifact-card live");
    expect(markup).toContain("Planilha, versão 3 · mudando agora");
  });

  it("keeps the first version as a new file", () => {
    const markup = render(<ArtifactCard artifactId="art_plan" version={1} title="Novo documento" kind="document" />);
    expect(markup).toContain("Documento, versão 1");
    expect(markup).not.toContain("nesta resposta");
  });
});
