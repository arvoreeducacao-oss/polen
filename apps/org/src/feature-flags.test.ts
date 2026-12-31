import { companyFeatures } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { PostHogFeatureFlags, featureFlagCacheMs, featureFlagKey } from "./feature-flags.ts";

type Call = { url: string; body: Record<string, unknown> };

function postHog(answers: Array<Response | Error>) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const answer = answers.shift() ?? new Error("no answer left");
    if (answer instanceof Error) throw answer;
    return answer;
  }) as typeof globalThis.fetch;
  return { calls, fetch: fakeFetch };
}

function flagsAnswer(enabled: Record<string, boolean>): Response {
  const flags = Object.fromEntries(Object.entries(enabled).map(([key, on]) => [key, { key, enabled: on }]));
  return Response.json({ flags, errorsWhileComputingFlags: false });
}

describe("PostHogFeatureFlags", () => {
  const config = { url: "https://flags.northwind.example.com", projectKey: "phc_northwind" };

  it("asks for the company features by the person's email and keeps the ones turned on", async () => {
    const server = postHog([flagsAnswer({ [featureFlagKey("agent-voice")]: true, "another-product-flag": true })]);
    const flags = new PostHogFeatureFlags(config, { fetch: server.fetch });

    expect(await flags.enabledFor({ email: " Ana.Souza@Northwind.example " })).toEqual(["agent-voice"]);
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]?.url).toBe("https://flags.northwind.example.com/flags/?v=2");
    expect(server.calls[0]?.body).toEqual({
      api_key: "phc_northwind",
      distinct_id: "ana.souza@northwind.example",
      person_properties: { email: "ana.souza@northwind.example" },
      flag_keys_to_evaluate: companyFeatures.map(featureFlagKey),
    });
  });

  it("names each flag after the product", () => {
    expect(featureFlagKey("agent-voice")).toBe("polen-agent-voice");
  });

  it("answers from memory for a minute, then asks again", async () => {
    let now = 1_000;
    const server = postHog([
      flagsAnswer({ [featureFlagKey("agent-voice")]: true }),
      flagsAnswer({ [featureFlagKey("agent-voice")]: false }),
    ]);
    const flags = new PostHogFeatureFlags(config, { fetch: server.fetch, now: () => now });
    const person = { email: "ana.souza@northwind.example" };

    expect(await flags.enabledFor(person)).toEqual(["agent-voice"]);
    now += featureFlagCacheMs - 1;
    expect(await flags.enabledFor(person)).toEqual(["agent-voice"]);
    expect(server.calls).toHaveLength(1);
    now += 1;
    expect(await flags.enabledFor(person)).toEqual([]);
    expect(server.calls).toHaveLength(2);
  });

  it("asks once when the same person is asked about twice at the same time", async () => {
    const server = postHog([flagsAnswer({ [featureFlagKey("agent-voice")]: true })]);
    const flags = new PostHogFeatureFlags(config, { fetch: server.fetch });
    const person = { email: "ana.souza@northwind.example" };

    const answers = await Promise.all([flags.enabledFor(person), flags.enabledFor(person)]);

    expect(answers).toEqual([["agent-voice"], ["agent-voice"]]);
    expect(server.calls).toHaveLength(1);
  });

  it("keeps everything off when PostHog never answered", async () => {
    const server = postHog([new Error("offline"), new Response("nope", { status: 500 })]);
    let now = 0;
    const flags = new PostHogFeatureFlags(config, { fetch: server.fetch, now: () => now });
    const person = { email: "ana.souza@northwind.example" };

    expect(await flags.enabledFor(person)).toEqual([]);
    now += featureFlagCacheMs;
    expect(await flags.enabledFor(person)).toEqual([]);
  });

  it("keeps the last answer when PostHog fails later", async () => {
    let now = 0;
    const server = postHog([flagsAnswer({ [featureFlagKey("agent-voice")]: true }), new Error("offline")]);
    const flags = new PostHogFeatureFlags(config, { fetch: server.fetch, now: () => now });
    const person = { email: "ana.souza@northwind.example" };

    expect(await flags.enabledFor(person)).toEqual(["agent-voice"]);
    now += featureFlagCacheMs;
    expect(await flags.enabledFor(person)).toEqual(["agent-voice"]);
  });

  it("refuses an answer in the wrong shape", async () => {
    const server = postHog([Response.json({ featureFlags: { [featureFlagKey("agent-voice")]: true } })]);
    const flags = new PostHogFeatureFlags(config, { fetch: server.fetch });

    expect(await flags.enabledFor({ email: "ana.souza@northwind.example" })).toEqual([]);
  });
});
