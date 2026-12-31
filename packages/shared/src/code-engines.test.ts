import { describe, expect, it } from "vitest";
import { enginesForConnection, pickEngine } from "./code.ts";

describe("code engines for a connection", () => {
  it("follows the provider for a person's own connections", () => {
    expect(enginesForConnection({ provider: "claude_code", kind: "plan" })).toEqual(["claude_code"]);
    expect(enginesForConnection({ provider: "anthropic", kind: "api_key" })).toEqual(["moss_agent"]);
    expect(enginesForConnection({ provider: "gemini_cli", kind: "plan" })).toEqual([]);
  });

  it("follows the company's rules for a company connection, in the usual order", () => {
    const company = {
      provider: "anthropic" as const,
      kind: "company",
      engines: ["moss_agent", "claude_code"] as const,
    };
    expect(enginesForConnection({ ...company, engines: [...company.engines] })).toEqual(["claude_code", "moss_agent"]);
    expect(enginesForConnection({ provider: "openai", kind: "company" })).toEqual([]);
  });

  it("keeps the engine asked for only when the connection allows it", () => {
    const company = {
      provider: "anthropic" as const,
      kind: "company",
      engines: ["moss_agent" as const, "claude_code" as const],
    };
    expect(pickEngine(company, "moss_agent")).toBe("moss_agent");
    expect(pickEngine(company, "codex")).toBeNull();
    expect(pickEngine(company)).toBe("claude_code");
    expect(pickEngine({ provider: "codex", kind: "plan" }, null)).toBe("codex");
  });
});
