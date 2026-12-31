import { describe, expect, it } from "vitest";
import {
  CheckCompanyKeyBody,
  CompanyAudience,
  CompanyPolicies,
  CreateCompanyConnectionBody,
  DirectoryPerson,
  MyCompany,
  PublishCompanySkillBody,
  PutCompanySpendLimitBody,
  UpdateCompanyInfoBody,
  canUse,
  companyModelRuleKey,
  defaultCompanyPolicies,
  effectiveLimit,
  limitState,
  maxCompanySkillBytes,
  proxyFamily,
  worstLimitState,
} from "./org.ts";

const engineering = "group-engineering";
const sales = "group-sales";

describe("canUse", () => {
  it("lets everyone in when the audience is everyone", () => {
    expect(canUse({ everyone: true }, [])).toBe(true);
  });

  it("lets in only members of a listed group", () => {
    const audience = { everyone: false as const, groupIds: [engineering] };
    expect(canUse(audience, [sales, engineering])).toBe(true);
    expect(canUse(audience, [sales])).toBe(false);
    expect(canUse(audience, [])).toBe(false);
  });

  it("refuses an audience that mixes everyone with groups", () => {
    expect(CompanyAudience.safeParse({ everyone: true, groupIds: [engineering] }).success).toBe(false);
  });
});

describe("effectiveLimit", () => {
  it("prefers the person's own limit", () => {
    expect(
      effectiveLimit({
        personMicros: 10_000_000,
        groups: [{ groupId: engineering, perPersonMicros: 300_000_000 }],
        defaultMicros: 60_000_000,
      }),
    ).toEqual({ limitMicros: 10_000_000, source: "person", groupId: null });
  });

  it("takes the highest per-person limit among the groups and bills that group", () => {
    expect(
      effectiveLimit({
        personMicros: null,
        groups: [
          { groupId: sales, perPersonMicros: 150_000_000 },
          { groupId: engineering, perPersonMicros: 300_000_000 },
          { groupId: "group-no-limit", perPersonMicros: null },
        ],
        defaultMicros: 60_000_000,
      }),
    ).toEqual({ limitMicros: 300_000_000, source: "group", groupId: engineering });
  });

  it("falls back to the default when no group sets a limit", () => {
    expect(
      effectiveLimit({
        personMicros: null,
        groups: [{ groupId: sales, perPersonMicros: null }],
        defaultMicros: 60_000_000,
      }),
    ).toEqual({ limitMicros: 60_000_000, source: "default", groupId: null });
  });
});

describe("limitState", () => {
  it("warns at 80% and blocks at 100%", () => {
    expect(limitState(79_999_999, 100_000_000)).toBe("ok");
    expect(limitState(80_000_000, 100_000_000)).toBe("warning");
    expect(limitState(100_000_000, 100_000_000)).toBe("blocked");
    expect(limitState(5_000_000, null)).toBe("ok");
  });

  it("blocks at once with a zero limit", () => {
    expect(limitState(0, 0)).toBe("blocked");
  });

  it("keeps the worst of the person's and the group's states", () => {
    expect(worstLimitState(["ok", "warning"])).toBe("warning");
    expect(worstLimitState(["warning", "blocked", "ok"])).toBe("blocked");
    expect(worstLimitState([])).toBe("ok");
  });
});

describe("company connections", () => {
  const key = "sk-northwind-example-key";

  it("needs an https base address only for an OpenAI-compatible provider", () => {
    expect(
      CreateCompanyConnectionBody.safeParse({ provider: "anthropic", key, audience: { everyone: true } }).success,
    ).toBe(true);
    expect(
      CreateCompanyConnectionBody.safeParse({
        provider: "custom",
        baseUrl: "https://models.example.com/v1",
        key,
        audience: { everyone: true },
      }).success,
    ).toBe(true);
    expect(
      CreateCompanyConnectionBody.safeParse({ provider: "custom", key, audience: { everyone: true } }).success,
    ).toBe(false);
    expect(
      CreateCompanyConnectionBody.safeParse({
        provider: "custom",
        baseUrl: "http://models.example.com/v1",
        key,
        audience: { everyone: true },
      }).success,
    ).toBe(false);
    expect(
      CheckCompanyKeyBody.safeParse({ provider: "openai", baseUrl: "https://models.example.com/v1", key }).success,
    ).toBe(false);
  });

  it("refuses fields it does not know", () => {
    expect(
      CreateCompanyConnectionBody.safeParse({ provider: "openai", key, audience: { everyone: true }, value: key })
        .success,
    ).toBe(false);
  });

  it("sends Anthropic to its own surface and everything else to the OpenAI-compatible one", () => {
    expect(proxyFamily("anthropic")).toBe("anthropic");
    expect(proxyFamily("google")).toBe("openai");
    expect(proxyFamily("custom")).toBe("openai");
    expect(companyModelRuleKey("conn-anthropic", "claude-sonnet-5-5")).toBe("model:conn-anthropic:claude-sonnet-5-5");
  });
});

describe("company settings", () => {
  it("starts with personal keys off and every company ask left to each person", () => {
    expect(CompanyPolicies.parse(defaultCompanyPolicies)).toEqual(defaultCompanyPolicies);
    expect(defaultCompanyPolicies.bring.ownApiKeys).toBe(false);
    expect(defaultCompanyPolicies.alwaysAsk).toEqual({ publishCode: false, sendMessages: false, runCommands: false });
  });

  it("takes a group total only for a group", () => {
    expect(
      PutCompanySpendLimitBody.safeParse({
        subject: { kind: "group", id: engineering },
        perPersonMicros: 300_000_000,
        totalMicros: 4_000_000_000,
      }).success,
    ).toBe(true);
    expect(
      PutCompanySpendLimitBody.safeParse({
        subject: { kind: "person", id: "person-iara-01" },
        perPersonMicros: 10_000_000,
        totalMicros: 4_000_000_000,
      }).success,
    ).toBe(false);
    expect(
      PutCompanySpendLimitBody.safeParse({
        subject: { kind: "default" },
        perPersonMicros: 60_000_000,
        totalMicros: null,
        monthSpendMicros: 1,
      }).success,
    ).toBe(false);
  });

  it("caps a published skill at 64 KB", () => {
    const skill = { name: "Proposal review", description: "", mode: "optional", audience: { everyone: true } };
    expect(PublishCompanySkillBody.safeParse({ ...skill, body: "a".repeat(maxCompanySkillBytes) }).success).toBe(true);
    expect(PublishCompanySkillBody.safeParse({ ...skill, body: "a".repeat(maxCompanySkillBytes + 1) }).success).toBe(
      false,
    );
  });

  it("takes only a real time zone", () => {
    expect(UpdateCompanyInfoBody.safeParse({ timeZone: "America/Sao_Paulo" }).success).toBe(true);
    expect(UpdateCompanyInfoBody.safeParse({ timeZone: "Mars/Olympus" }).success).toBe(false);
  });
});

describe("MyCompany", () => {
  it("reads what the person's engine gets", () => {
    const parsed = MyCompany.parse({
      version: "7",
      company: { name: "Northwind", timeZone: "UTC", domains: ["example.com"] },
      person: {
        id: "person-iara-01",
        name: "Iara Teles",
        email: "iara@example.com",
        role: "member",
        groups: [{ id: "group-product", name: "Product" }],
      },
      connections: [
        {
          id: "conn-anthropic",
          provider: "anthropic",
          label: "Anthropic",
          models: [{ id: "claude-sonnet-5-5", label: "Sonnet 5.5", costly: false }],
          engines: ["chat", "claude_code"],
        },
      ],
      limit: {
        spentMicros: 38_400_000,
        limitMicros: 60_000_000,
        warnAtPercent: 80,
        state: "ok",
        resetsAt: "2026-12-01T00:00:00Z",
        source: "default",
        groupId: null,
      },
      policies: defaultCompanyPolicies,
      connectors: { allowed: [{ id: "github", writes: "ask" }], custom: "blocked" },
      skills: [],
      ownSkills: true,
    });
    expect(parsed.connections[0]?.engines).toContain("claude_code");
  });
});

describe("the directory feed's people", () => {
  const ada = {
    id: "person_ada_0001",
    email: "ada@northwind.example.com",
    sub: null,
    name: "Ada",
    active: true,
    role: "member",
  };
  const photo = "https://lh3.googleusercontent.com/a/ada-photo=s96-c";

  it("reads a person from an older service that sends no photo", () => {
    expect(DirectoryPerson.parse(ada).picture).toBeUndefined();
  });

  it("keeps an https photo and turns anything else into no photo, so one bad entry never stops the feed", () => {
    expect(DirectoryPerson.parse({ ...ada, picture: photo }).picture).toBe(photo);
    for (const picture of [
      "http://lh3.googleusercontent.com/a/ada",
      "javascript:alert(1)",
      `${photo}${"a".repeat(2000)}`,
      7,
    ]) {
      expect(DirectoryPerson.parse({ ...ada, picture }).picture).toBeNull();
    }
  });
});
