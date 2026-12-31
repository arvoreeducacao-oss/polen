import { describe, expect, it } from "vitest";
import { displayName, formatCompanyDay, formatMoney, initials, nearLimitPercent } from "./format.ts";

describe("initials", () => {
  it("takes the first and last name", () => {
    expect(initials("Iara Teles")).toBe("IT");
    expect(initials("  maria da silva  ")).toBe("MS");
  });

  it("works with one name or none", () => {
    expect(initials("Caio")).toBe("C");
    expect(initials("")).toBe("");
  });
});

describe("displayName", () => {
  it("falls back to the email when the name is missing", () => {
    expect(displayName({ name: "Iara Teles", email: "iara@northwind.example.com" })).toBe("Iara Teles");
    expect(displayName({ name: null, email: "caio@northwind.example.com" })).toBe("caio@northwind.example.com");
    expect(displayName({ name: "  ", email: "caio@northwind.example.com" })).toBe("caio@northwind.example.com");
  });
});

describe("nearLimitPercent", () => {
  it("shows the percent from the warning on", () => {
    expect(nearLimitPercent(0.92)).toBe(92);
    expect(nearLimitPercent(0.8)).toBe(80);
    expect(nearLimitPercent(1.3)).toBe(130);
  });

  it("stays quiet below the warning or without a limit", () => {
    expect(nearLimitPercent(0.2)).toBeNull();
    expect(nearLimitPercent(null)).toBeNull();
    expect(nearLimitPercent(0.85, 90)).toBeNull();
  });
});

describe("formatMoney", () => {
  it("drops cents from large amounts and groups thousands", () => {
    expect(formatMoney(3_720_000_000, "en")).toBe("$3,720");
    expect(formatMoney(55_200_000, "en")).toBe("$55.20");
    expect(formatMoney(60_000_000, "en")).toBe("$60");
    expect(formatMoney(0, "en")).toBe("$0");
  });
});

describe("formatCompanyDay", () => {
  it("names the day in the company's time zone, not the browser's", () => {
    expect(formatCompanyDay("2026-12-01T00:00:00.000Z", "pt-BR", "UTC")).toBe("1 de dezembro");
    expect(formatCompanyDay("2026-12-01T03:00:00.000Z", "en-US", "America/Sao_Paulo")).toBe("December 1");
  });

  it("falls back to the browser's zone when the company's is unknown", () => {
    expect(formatCompanyDay("2026-12-15T12:00:00.000Z", "en-US", "Mars/Olympus")).toBe("December 15");
  });
});
