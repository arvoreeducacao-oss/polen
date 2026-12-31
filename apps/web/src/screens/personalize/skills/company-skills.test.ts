import { afterEach, describe, expect, it, vi } from "vitest";
import { personalizeApi } from "../api.ts";

function answer(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the company's skills", () => {
  it("reads always-on and optional skills, with an empty description when the company left it out", async () => {
    answer(200, {
      companyName: "Northwind",
      ownSkills: false,
      skills: [
        {
          id: "skill_brand",
          name: "brand-voice",
          description: "Writes in the Northwind tone",
          mode: "always",
          on: true,
        },
        { id: "skill_contracts", name: "contract-summary", mode: "optional", on: false },
      ],
    });
    const result = await personalizeApi.companySkills();
    expect(result.ownSkills).toBe(false);
    expect(result.skills.map((skill) => [skill.name, skill.mode, skill.on, skill.description])).toEqual([
      ["brand-voice", "always", true, "Writes in the Northwind tone"],
      ["contract-summary", "optional", false, ""],
    ]);
  });

  it("refuses an answer that does not follow the contract", async () => {
    answer(200, { companyName: "Northwind", ownSkills: true, skills: [{ id: "x", name: "x", mode: "sometimes" }] });
    await expect(personalizeApi.companySkills()).rejects.toThrow();
  });

  it("turns an optional skill on with an empty answer from the engine", async () => {
    const calls = answer(204);
    await expect(personalizeApi.setCompanySkill("skill_contracts", true)).resolves.toBeUndefined();
    expect(calls[0]?.url).toBe("/api/skills/company/skill_contracts");
    expect(calls[0]?.init.method).toBe("PUT");
    expect(calls[0]?.init.body).toBe(JSON.stringify({ on: true }));
  });
});
