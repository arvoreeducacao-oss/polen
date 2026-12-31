import { describe, expect, it } from "vitest";
import type { VaultSecret } from "@polen/shared";
import { translate, type Locale, type MessageKey, type Vars } from "@polen/shared/i18n";
import { secretLine } from "./secret-line.ts";

const secret: VaultSecret = {
  name: "NORTHWIND_CRM_KEY",
  label: "Chave de API do Northwind CRM",
  origin: "asked",
  createdAt: "2026-12-07T09:00:00",
  updatedAt: "2026-12-07T09:00:00",
  lastUsedAt: "2026-12-07T11:58:00",
};

const line = (value: VaultSecret, now: string, locale: Locale = "pt-BR") =>
  secretLine(value, { t: (key: MessageKey, vars?: Vars) => translate(locale, key, vars), locale, now: new Date(now) });

describe("the line under a key in the vault", () => {
  it("says where it came from, when it was saved and when it was last used", () => {
    expect(line(secret, "2026-12-07T12:00:00")).toBe("Chave de API do Northwind CRM · guardada hoje, usada há 2 min");
  });

  it("names a key pasted in a message, and one never used", () => {
    expect(
      line(
        { ...secret, origin: "pasted", createdAt: "2026-12-06T10:00:00", lastUsedAt: "2026-12-07T09:00:00" },
        "2026-12-07T12:00:00",
      ),
    ).toBe("Colada numa mensagem · guardada ontem, usada há 3 h");
    expect(line({ ...secret, createdAt: "2026-12-02T10:00:00", lastUsedAt: null }, "2026-12-07T12:00:00", "en")).toBe(
      "Chave de API do Northwind CRM · saved on Dec 2, never used",
    );
  });
});
