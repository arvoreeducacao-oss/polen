import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { connectorErrorCodes, type Connector } from "@polen/shared";
import { isMessageKey, translate } from "@polen/shared/i18n";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { ConnectorErrorNotice } from "./connector-detail.tsx";

function render(connector: Pick<Connector, "errorCode" | "errorDetail">, locale: "en" | "pt-BR" = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale={locale}>
        <ConnectorErrorNotice connector={connector} onGitHubLinked={() => undefined} onToken={() => undefined} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("a connector that failed", () => {
  it("says what to do next and keeps the technical reason behind Details", () => {
    const html = render(
      { errorCode: "forbidden", errorDetail: "HTTP 403 | Error POSTing to endpoint: forbidden" },
      "pt-BR",
    );
    expect(html).toContain("Acesso negado");
    expect(html).toContain("<summary>Detalhes</summary>");
    expect(html).toContain("HTTP 403 | Error POSTing to endpoint: forbidden");
  });

  it("asks to link GitHub when the GitHub connector has no account to use", () => {
    const html = render({ errorCode: "github_link_needed", errorDetail: null });
    expect(html).toContain("Connect your GitHub account to use this connector.");
    expect(html).not.toContain("<details");
  });

  it("offers to paste a token where the server cannot sign in by itself", () => {
    const html = render({ errorCode: "github_token_needed", errorDetail: null }, "pt-BR");
    expect(html).toContain("Cole um token do GitHub abaixo.");
    expect(html).toContain('type="password"');
    expect(html).toContain("Salvar e conectar");
    expect(render({ errorCode: "server_error", errorDetail: null })).not.toContain('type="password"');
  });

  it("never calls a failure unknown, in any language", () => {
    for (const code of connectorErrorCodes) {
      const key = `connectors.error.${code}`;
      expect(isMessageKey(key)).toBe(true);
      if (!isMessageKey(key)) continue;
      expect(translate("en", key)).not.toMatch(/unknown reason/i);
      expect(translate("pt-BR", key)).not.toMatch(/motivo desconhecido/i);
    }
    expect(render({ errorCode: null, errorDetail: null })).not.toMatch(/unknown reason/i);
    expect(render({ errorCode: "unknown", errorDetail: null }, "pt-BR")).not.toMatch(/motivo desconhecido/i);
  });
});
