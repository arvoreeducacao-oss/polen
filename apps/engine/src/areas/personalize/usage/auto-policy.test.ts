import { describe, expect, it } from "vitest";
import { AiJobs, defaultCompanyPolicies, openBring, type MyCompany } from "@polen/shared";
import { autoPolicy, companyTaskChoices, withCompanySpend } from "./auto-policy.ts";

function company(overrides: Partial<MyCompany> = {}): MyCompany {
  return {
    version: "1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example"] },
    person: {
      id: "person0001",
      email: "iara@northwind.example",
      name: "Iara Teles",
      role: "member",
      groups: [],
    },
    connections: [
      { id: "northwind01", provider: "anthropic", label: "Northwind Anthropic", models: [], engines: ["chat"] },
    ],
    limit: {
      spentMicros: 0,
      limitMicros: null,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies: defaultCompanyPolicies,
    connectors: { allowed: [], custom: "allowed" },
    skills: [],
    ownSkills: true,
    ...overrides,
  };
}

describe("companyTaskChoices", () => {
  it("points each kind at the company's connection as the engine names it", () => {
    expect(
      companyTaskChoices(
        company({ aiTasks: { slides_design: { connectionId: "northwind01", modelId: "claude-sonnet-5-5" } } }),
      ),
    ).toEqual({ slides_design: { connectionId: "company-northwind01", modelId: "claude-sonnet-5-5" } });
  });

  it("is empty without a company or without choices", () => {
    expect(companyTaskChoices(null)).toEqual({});
    expect(companyTaskChoices(company())).toEqual({});
  });
});

describe("autoPolicy", () => {
  it("takes the person's jobs and the company's rules on what people bring", () => {
    const jobs = AiJobs.parse({ code: { connectionId: "con_key", modelId: "claude-opus-5-5" } });
    expect(autoPolicy({ jobs, company: company() })).toEqual({
      company: {},
      person: { code: { connectionId: "con_key", modelId: "claude-opus-5-5" } },
      bring: defaultCompanyPolicies.bring,
    });
    expect(autoPolicy({ jobs, company: null }).bring).toEqual(openBring);
  });
});

describe("withCompanySpend", () => {
  it("marks the company's connections when the person is near the company's limit", () => {
    const near = company({ limit: { ...company().limit, state: "warning" } });
    expect(withCompanySpend(new Map([["con_key", "ok"]]), near)).toEqual(
      new Map([
        ["con_key", "ok"],
        ["company-northwind01", "warning"],
      ]),
    );
    expect(withCompanySpend(new Map(), company())).toEqual(new Map());
  });
});
