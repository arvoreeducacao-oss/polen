import { describe, expect, it } from "vitest";
import type { CompanyModelRule } from "@polen/shared";
import {
  audienceReachesAnyone,
  formatPrice,
  needsPriceFirst,
  parsePrice,
  priceComesFromGateway,
  priceIsAdjusted,
  priceIsFromTable,
  priceText,
  readPrice,
} from "./prices.ts";

function rule(change: Partial<CompanyModelRule>): CompanyModelRule {
  return {
    key: "model:con-1:llama",
    kind: "model",
    provider: "openrouter",
    connectionId: "con-1",
    modelId: "llama",
    label: "Llama 4 70B",
    costly: false,
    audience: { everyone: false, groupIds: [] },
    price: null,
    knownPrice: null,
    ...change,
  };
}

describe("model prices", () => {
  const price = (input: number, output: number) => ({
    inputMicrosPerMillion: input,
    outputMicrosPerMillion: output,
  });

  it("knows when an audience reaches someone", () => {
    expect(audienceReachesAnyone({ everyone: true })).toBe(true);
    expect(audienceReachesAnyone({ everyone: false, groupIds: ["grp-1"] })).toBe(true);
    expect(audienceReachesAnyone({ everyone: false, groupIds: [] })).toBe(false);
  });

  it("asks for a price only when a model without one would reach someone", () => {
    const reach = { everyone: false, groupIds: ["grp-1"] };
    expect(needsPriceFirst(rule({}), reach)).toBe(true);
    expect(needsPriceFirst(rule({}), { everyone: false, groupIds: [] })).toBe(false);
    expect(needsPriceFirst(rule({ price: price(1, 1) }), reach)).toBe(false);
    expect(needsPriceFirst(rule({ kind: "engine", key: "engine:codex" }), reach)).toBe(false);
  });

  it("tells the table's price from one an admin set", () => {
    expect(priceIsFromTable(rule({ price: price(3, 15), knownPrice: price(3, 15) }))).toBe(true);
    expect(priceIsFromTable(rule({ price: price(2, 12), knownPrice: price(3, 15) }))).toBe(false);
    expect(priceIsFromTable(rule({ price: price(2, 12) }))).toBe(false);
    expect(priceIsFromTable(rule({}))).toBe(false);
  });

  it("reads typed prices in dollars, with a dot or a comma", () => {
    expect(parsePrice("3")).toBe(3_000_000);
    expect(parsePrice("$0.075")).toBe(75_000);
    expect(parsePrice("1,25")).toBe(1_250_000);
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("-1")).toBeNull();
    expect(parsePrice("abc")).toBeNull();
    expect(parsePrice("1000")).toBe(1_000_000_000);
    expect(parsePrice("1000.01")).toBeNull();
  });

  it("needs both prices to make one", () => {
    expect(readPrice("3", "15")).toEqual(price(3_000_000, 15_000_000));
    expect(readPrice("3", "")).toBeNull();
  });

  it("turns micros back into the text of a field and a label", () => {
    expect(priceText(75_000)).toBe("0.075");
    expect(priceText(null)).toBe("");
    expect(formatPrice(5_000_000, "en")).toBe("$5");
    expect(formatPrice(75_000, "en")).toBe("$0.075");
    expect(formatPrice(1_100_000, "en")).toBe("$1.10");
  });
});

describe("price sources", () => {
  const listed = { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 10000000 };

  it("calls a price adjusted only when an admin moved it away from a known one", () => {
    expect(priceIsAdjusted(rule({ price: listed, knownPrice: listed }))).toBe(false);
    expect(priceIsAdjusted(rule({ price: { ...listed, outputMicrosPerMillion: 9000000 }, knownPrice: listed }))).toBe(
      true,
    );
    expect(priceIsAdjusted(rule({ price: listed, knownPrice: null }))).toBe(false);
    expect(priceIsAdjusted(rule({ price: null, knownPrice: listed }))).toBe(false);
  });

  it("knows which prices come from a gateway", () => {
    expect(priceComesFromGateway(rule({ provider: "openrouter" }))).toBe(true);
    expect(priceComesFromGateway(rule({ provider: "vercel" }))).toBe(true);
    expect(priceComesFromGateway(rule({ provider: "openai" }))).toBe(false);
    expect(priceComesFromGateway(rule({ provider: null }))).toBe(false);
  });
});
