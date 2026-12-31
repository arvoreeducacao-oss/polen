import { afterEach, describe, expect, it } from "vitest";
import { AgentVoiceError, AgentVoiceToken, MyCompany, agentVoiceFunctionNames, type LiveSetup } from "@polen/shared";
import { agentVoiceTokensPerHour } from "./engine-routes.ts";
import type { FeatureFlags } from "./feature-flags.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const iaraOnly: FeatureFlags = {
  enabledFor: async ({ email }) => (email === "iara@northwind.example.com" ? ["agent-voice"] : []),
};

async function openVoiceOrg(options: { keyed?: boolean; mintFails?: boolean } = {}) {
  const minted: { apiKey: string; setup: LiveSetup }[] = [];
  const org = await openTestOrg({
    people: ["iara", "caio"],
    featureFlags: iaraOnly,
    ...(options.keyed === false
      ? {}
      : {
          agentVoice: {
            apiKey: "company-live-key",
            mint: async (input) => {
              if (options.mintFails) throw new AgentVoiceError("auth");
              minted.push(input);
              return "auth_tokens/northwind";
            },
          },
        }),
  });
  orgs.push(org);
  return { org, minted };
}

describe("agent voice token", () => {
  it("mints a Live token with the company key for a person with the voice turned on", async () => {
    const { org, minted } = await openVoiceOrg();

    const response = await org.call("iara", "POST", "/engine/agent-voice/token", { instructions: "Be brief." });

    expect(response.status).toBe(200);
    expect(AgentVoiceToken.parse(response.json)).toEqual({ token: "auth_tokens/northwind" });
    expect(minted).toHaveLength(1);
    expect(minted[0]?.apiKey).toBe("company-live-key");
    expect(minted[0]?.setup.instructions).toBe("Be brief.");
    expect(minted[0]?.setup.functions.map((fn) => fn.name)).toEqual(Object.values(agentVoiceFunctionNames));
    expect(JSON.stringify(response.json)).not.toContain("company-live-key");
  });

  it("refuses a person without the voice turned on", async () => {
    const { org, minted } = await openVoiceOrg();

    const response = await org.call("caio", "POST", "/engine/agent-voice/token", { instructions: "Be brief." });

    expect(response.status).toBe(403);
    expect(minted).toEqual([]);
  });

  it("caps the tokens each person gets in an hour", async () => {
    const { org, minted } = await openVoiceOrg();

    for (let index = 0; index < agentVoiceTokensPerHour; index += 1) {
      const response = await org.call("iara", "POST", "/engine/agent-voice/token", { instructions: "Be brief." });
      expect(response.status).toBe(200);
    }
    const over = await org.call("iara", "POST", "/engine/agent-voice/token", { instructions: "Be brief." });

    expect(over.status).toBe(429);
    expect(minted).toHaveLength(agentVoiceTokensPerHour);
  });

  it("refuses a body without instructions", async () => {
    const { org } = await openVoiceOrg();

    const response = await org.call("iara", "POST", "/engine/agent-voice/token", { instructions: "" });

    expect(response.status).toBe(400);
  });

  it("answers unavailable when Google refuses the company key", async () => {
    const { org } = await openVoiceOrg({ mintFails: true });

    const response = await org.call("iara", "POST", "/engine/agent-voice/token", { instructions: "Be brief." });

    expect(response.status).toBe(503);
    expect(response.json).toEqual({ error: "unavailable" });
  });

  it("keeps the voice off for everyone while the company has no key", async () => {
    const { org } = await openVoiceOrg({ keyed: false });

    const me = MyCompany.parse((await org.call("iara", "GET", "/me")).json);
    const response = await org.call("iara", "POST", "/engine/agent-voice/token", { instructions: "Be brief." });

    expect(me.features).toBeUndefined();
    expect(response.status).toBe(403);
  });
});
