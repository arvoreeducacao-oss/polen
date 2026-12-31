import { describe, expect, it } from "vitest";
import { CompanyClient } from "./client.ts";

const orgUrl = "https://polen.northwind.example.com";

function org(answer: () => Response) {
  const calls: { method: string; target: string; body: string }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? "GET",
      target: new URL(String(input)).pathname,
      body: typeof init?.body === "string" ? init.body : "",
    });
    return answer();
  }) as typeof globalThis.fetch;
  return {
    calls,
    client: new CompanyClient({ upstream: () => ({ base: orgUrl, sign: () => "signed" }), fetch: fetchImpl }),
  };
}

describe("the company voice token", () => {
  it("asks the company for a Live token with the instructions", async () => {
    const { client, calls } = org(() => Response.json({ token: "auth_tokens/northwind" }));

    expect(await client.agentVoiceToken("Be brief.")).toBe("auth_tokens/northwind");
    expect(calls).toEqual([
      {
        method: "POST",
        target: "/org/api/engine/agent-voice/token",
        body: JSON.stringify({ instructions: "Be brief." }),
      },
    ]);
  });

  it("turns a refusal into not_allowed and anything else into unknown", async () => {
    const refused = org(() => Response.json({ error: "forbidden" }, { status: 403 }));
    await expect(refused.client.agentVoiceToken("Be brief.")).rejects.toMatchObject({ code: "not_allowed" });

    const down = org(() => Response.json({ error: "unavailable" }, { status: 503 }));
    await expect(down.client.agentVoiceToken("Be brief.")).rejects.toMatchObject({ code: "unknown" });

    const broken = org(() => new Response("not json", { status: 200 }));
    await expect(broken.client.agentVoiceToken("Be brief.")).rejects.toMatchObject({ code: "unknown" });
  });

  it("is not allowed without a company", async () => {
    const client = new CompanyClient({ upstream: () => null });
    await expect(client.agentVoiceToken("Be brief.")).rejects.toMatchObject({ code: "not_allowed" });
  });
});
