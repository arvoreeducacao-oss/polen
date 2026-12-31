import { describe, expect, it } from "vitest";
import { providers } from "@polen/shared";
import { translate } from "@polen/shared/i18n";
import { connectionName } from "./connection-name.ts";

const portuguese: Parameters<typeof connectionName>[0] = (key, vars) => translate("pt-BR", key, vars);

describe("the name of a connected AI on the phone", () => {
  it("reads a plan that kept its first name in the person's language", () => {
    const named = (["claude_code", "codex", "gemini_cli"] as const).map((provider) =>
      connectionName(portuguese, { provider, label: providers[provider].name }),
    );
    expect(named).toEqual(["Plano do Claude", "Plano do ChatGPT", "Plano do Gemini"]);
  });

  it("keeps the name the person gave", () => {
    expect(connectionName(portuguese, { provider: "claude_code", label: "Northwind" })).toBe("Northwind");
  });

  it("keeps the name of a key", () => {
    const label = providers.mistral.name;
    expect(connectionName(portuguese, { provider: "mistral", label })).toBe(label);
  });
});
