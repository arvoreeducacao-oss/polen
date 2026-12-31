import { describe, expect, it } from "vitest";
import { brand } from "../brand.ts";
import { en } from "./en.ts";
import { resolveLocale, translate, translatePlural } from "./index.ts";
import { ptBR } from "./pt-BR.ts";

describe("catalogs", () => {
  it("translate every English key into Portuguese", () => {
    const missing = Object.keys(en).filter((key) => !(key in ptBR));
    expect(missing).toEqual([]);
  });
});

describe("the product name", () => {
  it("comes from the brand in every message, never typed into the catalog", () => {
    for (const catalog of [en, ptBR]) {
      const typed = Object.entries(catalog).filter(
        ([key, text]) => text.includes(brand.name) || (/\bMoss\b/.test(text) && key !== "slides.theme.moss"),
      );
      expect(typed).toEqual([]);
    }
  });

  it("fills the brand with or without other variables", () => {
    expect(translate("en", "app.name")).toBe(brand.name);
    expect(translate("pt-BR", "mail.open")).toBe(`Abrir no ${brand.name}`);
    expect(translate("en", "mail.brand", { company: "Northwind" })).toBe(`${brand.name} · Northwind`);
  });
});

describe("translatePlural", () => {
  it("uses the zero form", () => {
    expect(translatePlural("pt-BR", "nav.aisConnected", 0)).toBe("Nenhuma IA conectada");
  });

  it("uses one and other", () => {
    expect(translatePlural("en", "nav.aisConnected", 1)).toBe("1 AI connected");
    expect(translatePlural("en", "nav.aisConnected", 3)).toBe("3 AIs connected");
  });
});

describe("translate", () => {
  it("fills variables", () => {
    expect(translate("en", "connect.detected", { account: "iara@northwind.example" })).toBe(
      "Signed in as iara@northwind.example",
    );
  });
});

describe("resolveLocale", () => {
  it("picks Portuguese for any pt tag", () => {
    expect(resolveLocale(["pt-PT", "en"])).toBe("pt-BR");
    expect(resolveLocale(["fr"])).toBe("en");
  });
});
