import { describe, expect, it } from "vitest";
import type { Connection, ModelOption } from "@polen/shared";
import { formatReset } from "../../lib/i18n.tsx";
import { limitFallbacks, limitResetsAt } from "./limit.ts";

function connection(id: string, kind: Connection["kind"], status: Connection["status"] = "ready"): Connection {
  return {
    id,
    provider: "anthropic",
    kind,
    label: id,
    baseUrl: null,
    account: null,
    status,
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    hasKey: true,
    createdAt: "2026-11-01T00:00:00Z",
  };
}

function option(connectionId: string, modelId: string, recommended = false): ModelOption {
  return {
    connectionId,
    provider: "anthropic",
    modelId,
    label: modelId,
    contextTokens: null,
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    efforts: [],
    defaultEffort: null,
    supportsImages: false,
    supportsTools: true,
    recommended,
  };
}

const companyClaude = connection("org:claude", "company");
const companyOpenAi = connection("org:openai", "company");
const ownPlan = connection("plan", "plan");
const models = [
  option("org:claude", "sonnet"),
  option("org:openai", "gpt-mini"),
  option("org:openai", "gpt", true),
  option("plan", "opus"),
];

describe("other AIs offered when a limit is reached", () => {
  it("offers the recommended model of every other ready connection", () => {
    expect(limitFallbacks(models, [ownPlan, companyClaude, companyOpenAi], "plan").map((item) => item.modelId)).toEqual(
      ["sonnet", "gpt"],
    );
  });

  it("leaves out the company's other connections, which share the same monthly limit", () => {
    expect(
      limitFallbacks(models, [companyClaude, companyOpenAi, ownPlan], "org:claude").map((item) => item.modelId),
    ).toEqual(["opus"]);
    expect(limitFallbacks(models, [companyClaude, companyOpenAi], "org:claude")).toEqual([]);
  });

  it("leaves out connections that are not ready", () => {
    expect(limitFallbacks(models, [companyClaude, connection("plan", "plan", "limited")], "org:claude")).toEqual([]);
  });
});

describe("when the limit comes back", () => {
  it("prefers the date in the refusal, then the connection's, then the company's for a company connection", () => {
    const limited = { ...companyClaude, limitResetsAt: "2026-12-01T03:00:00Z" };
    expect(limitResetsAt("2026-11-27T10:00:00Z", limited, "2026-12-01T03:00:00Z")).toBe("2026-11-27T10:00:00Z");
    expect(limitResetsAt(null, limited, null)).toBe("2026-12-01T03:00:00Z");
    expect(limitResetsAt(null, companyClaude, "2026-12-01T03:00:00Z")).toBe("2026-12-01T03:00:00Z");
    expect(limitResetsAt(null, ownPlan, "2026-12-01T03:00:00Z")).toBeNull();
  });

  it("says the day when it is a day or more away, and the time when it is sooner", () => {
    const now = new Date("2026-11-26T12:00:00Z");
    expect(formatReset("en", "2026-12-01T12:00:00Z", now)).toBe("Tuesday, December 1");
    expect(formatReset("pt-BR", "2026-12-01T12:00:00Z", now)).toBe("terça-feira, 1 de dezembro");
    expect(formatReset("en", "2026-11-26T20:00:00Z", now)).not.toContain("November");
  });

  it("says the day in the company's time zone, where its month starts", () => {
    const now = new Date("2026-11-26T12:00:00Z");
    const companyMonthStart = "2026-12-01T03:00:00Z";
    expect(formatReset("pt-BR", companyMonthStart, now, "America/Sao_Paulo")).toBe("terça-feira, 1 de dezembro");
    expect(formatReset("pt-BR", companyMonthStart, now, "America/Los_Angeles")).toBe("segunda-feira, 30 de novembro");
    expect(formatReset("en", companyMonthStart, now, "Not/AZone")).toBe(formatReset("en", companyMonthStart, now));
  });
});
