import { describe, expect, it } from "vitest";
import { defaultCompanyPolicies } from "@polen/shared";
import { engineBlocked, folderBlock, placeBlocked, type CompanyCodeRules } from "./company-code.ts";

const everything = defaultCompanyPolicies.code;
const onlyPolenOnComputers: CompanyCodeRules = { where: { computer: true, cloud: false }, agents: ["moss"] };

describe("what the company lets code do", () => {
  it("blocks nothing outside a company or with the default rules", () => {
    for (const rules of [null, everything]) {
      expect(engineBlocked(rules, "claude_code")).toBe(false);
      expect(engineBlocked(rules, "moss_agent")).toBe(false);
      expect(folderBlock(rules, "cloud")).toBeNull();
      expect(folderBlock(rules, "this_computer")).toBeNull();
    }
  });

  it("blocks the agents the company left out, counting the Pólen agent as moss", () => {
    expect(engineBlocked(onlyPolenOnComputers, "moss_agent")).toBe(false);
    expect(engineBlocked(onlyPolenOnComputers, "claude_code")).toBe(true);
    expect(engineBlocked(onlyPolenOnComputers, "codex")).toBe(true);
  });

  it("blocks folders in a place the company turned off", () => {
    expect(placeBlocked(onlyPolenOnComputers, "cloud")).toBe(true);
    expect(placeBlocked(onlyPolenOnComputers, "this_computer")).toBe(false);
    expect(folderBlock(onlyPolenOnComputers, "cloud")).toBe("place");
    expect(folderBlock(onlyPolenOnComputers, "this_computer")).toBeNull();
  });

  it("blocks folders everywhere when no agent is left", () => {
    const noAgents: CompanyCodeRules = { where: { computer: true, cloud: true }, agents: [] };
    expect(folderBlock(noAgents, "this_computer")).toBe("agents");
    expect(folderBlock(noAgents, "cloud")).toBe("agents");
  });
});
