import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CompanySlackApp } from "@polen/shared";
import { translate, type Locale } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { auditActionText, touchesKey } from "./audit.ts";
import { SlackAppCard, SlackTokensDialog, slackFailureKey, slackTokensOf } from "./slack-screen.tsx";

const connected: CompanySlackApp = {
  configured: true,
  teamId: "T0NORTHWIND",
  teamName: "Northwind",
  botUserId: "U0POLENBOT",
  botName: "polen",
  updatedAt: "2026-11-25T14:30:00.000Z",
};

function render(node: ReactNode, locale: Locale = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale={locale}>{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

describe("the company's Slack app in the console", () => {
  it("shows the workspace, the bot and when it changed, with replace and disconnect", () => {
    const html = render(
      <SlackAppCard app={connected} timeZone="America/Sao_Paulo" onReplace={() => undefined} />,
      "pt-BR",
    );
    expect(html).toContain("Ligado ao Northwind");
    expect(html).toContain("@polen");
    expect(html).toContain("25 de novembro");
    expect(html).toContain("Trocar os tokens");
    expect(html).toContain("Desligar");
    expect(html).not.toContain("xox");
  });

  it("asks for both tokens in empty password fields", () => {
    const html = render(<SlackTokensDialog onClose={() => undefined} />);
    expect(html.match(/type="password"/g)).toHaveLength(2);
    expect(html).toContain('value=""');
    expect(html).toContain("Bot token");
    expect(html).toContain("App-level token");
    expect(html).toContain("Check and save");
  });

  it("takes trimmed tokens with the right prefixes only", () => {
    expect(slackTokensOf(" xoxb-northwind-example ", "xapp-northwind-example\n")).toEqual({
      botToken: "xoxb-northwind-example",
      appToken: "xapp-northwind-example",
    });
    expect(slackTokensOf("xoxp-northwind-person", "xapp-northwind-example")).toBeNull();
    expect(slackTokensOf("xoxb-northwind-example", "xoxb-northwind-example")).toBeNull();
    expect(slackTokensOf("xoxb-has space", "xapp-northwind-example")).toBeNull();
    expect(slackTokensOf("", "")).toBeNull();
  });

  it("says which token Slack refused, in both languages", () => {
    expect(translate("en", slackFailureKey(new ApiError(400, "slack_bot_token_refused")))).toBe(
      "Slack refused the bot token. Copy the Bot User OAuth Token again.",
    );
    expect(translate("pt-BR", slackFailureKey(new ApiError(400, "slack_app_token_refused")))).toContain(
      "O Slack recusou o token do app",
    );
    expect(translate("pt-BR", slackFailureKey(new ApiError(503, "unavailable")))).toBe(
      "O Slack não respondeu. Tente de novo daqui a pouco.",
    );
    expect(slackFailureKey(new Error("boom"))).toBe("prefs.saveFailed");
  });

  it("names the Slack changes in the audit log and marks the one that keeps tokens", () => {
    expect(translate("en", auditActionText.slack_app_configured, { target: "Northwind" })).toBe(
      "Connected the Slack app to the Northwind workspace",
    );
    expect(translate("pt-BR", auditActionText.slack_app_removed, { target: "Northwind" })).toBe(
      "Desligou o app do Slack do workspace Northwind",
    );
    const event = (action: "slack_app_configured" | "slack_app_removed") => ({
      seq: 1,
      at: "2026-11-25T14:30:00.000Z",
      category: "settings" as const,
      actor: { kind: "person" as const, id: "per-davi00", name: "Davi Lima" },
      action,
      object: { kind: "slack_app", id: "T0NORTHWIND", label: "Northwind" },
      detail: {},
      from: { kind: "computer" as const, name: null },
    });
    expect(touchesKey(event("slack_app_configured"))).toBe(true);
    expect(touchesKey(event("slack_app_removed"))).toBe(false);
  });
});
