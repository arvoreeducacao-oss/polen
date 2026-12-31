import { afterEach, describe, expect, it } from "vitest";
import { CompanyEventPage, CompanySlackApp } from "@polen/shared";
import { readSlackAppSecrets, slackApiBase } from "./slack-app.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const botToken = "xoxb-northwind-example-bot";
const otherBotToken = "xoxb-harbor-example-bot";
const appToken = "xapp-northwind-example-app";
const tokens = { botToken, appToken };

type SlackCall = { url: string; method: string; authorization: string | null; redirect: string | undefined };
type SlackAnswer = { status?: number; body: unknown } | "unreachable";

const northwind = {
  ok: true,
  url: "https://northwind.slack.com/",
  team: "Northwind",
  user: "polen",
  team_id: "T0NORTHWIND",
  user_id: "U0POLENBOT",
  bot_id: "B0POLENBOT",
};
const harbor = { ...northwind, team: "Northwind Harbor", team_id: "T0HARBOR" };

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

async function setup(answers: Partial<Record<string, SlackAnswer>> = {}) {
  const calls: SlackCall[] = [];
  const answerFor = (method: string, token: string): SlackAnswer => {
    const fixed = answers[`${method}:${token}`] ?? answers[method];
    if (fixed) return fixed;
    if (method === "auth.test") return { body: token === otherBotToken ? harbor : northwind };
    return { body: { ok: true, url: "wss://wss-primary.slack.com/link/?ticket=example" } };
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const authorization = headers.get("authorization");
    calls.push({ url, method: init?.method ?? "GET", authorization, redirect: init?.redirect });
    const answer = answerFor(url.slice(slackApiBase.length + 1), (authorization ?? "").replace(/^Bearer /, ""));
    if (answer === "unreachable") throw new TypeError("fetch failed");
    return new Response(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body), {
      status: answer.status ?? 200,
    });
  }) as unknown as typeof fetch;
  const org = await openTestOrg({ people: ["iara", "davi"], fixedAdmins: ["davi"], upstream: { fetch: fetchFn } });
  orgs.push(org);
  await org.call("iara", "GET", "/me");
  const status = async () => CompanySlackApp.parse((await org.call("davi", "GET", "/admin/slack")).json);
  const events = async () =>
    CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=20")).json).events.filter(
      (event) => event.action.startsWith("slack_app_"),
    );
  return { org, calls, status, events };
}

describe("the company's Slack app", () => {
  it("starts unset, and only admins read or change it", async () => {
    const { org, status, calls } = await setup();
    expect(await status()).toEqual({
      configured: false,
      teamId: null,
      teamName: null,
      botUserId: null,
      botName: null,
      updatedAt: null,
    });
    expect((await org.call("iara", "GET", "/admin/slack")).status).toBe(403);
    expect((await org.call("iara", "PUT", "/admin/slack", tokens)).status).toBe(403);
    expect((await org.call("iara", "DELETE", "/admin/slack")).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("checks both tokens with Slack, seals them and answers only the workspace and the bot", async () => {
    const { org, status, calls } = await setup();
    const saved = await org.call("davi", "PUT", "/admin/slack", tokens);
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({
      configured: true,
      teamId: "T0NORTHWIND",
      teamName: "Northwind",
      botUserId: "U0POLENBOT",
      botName: "polen",
    });
    expect(JSON.stringify(saved.json)).not.toContain("xox");
    expect(JSON.stringify(await status())).not.toContain("xapp");
    expect(calls).toEqual([
      { url: `${slackApiBase}/auth.test`, method: "POST", authorization: `Bearer ${botToken}`, redirect: "error" },
      {
        url: `${slackApiBase}/apps.connections.open`,
        method: "POST",
        authorization: `Bearer ${appToken}`,
        redirect: "error",
      },
    ]);
    const stored = await org.database.query("SELECT * FROM org_slack_app");
    expect(
      JSON.stringify(stored.rows, (_key, value: unknown) =>
        value instanceof Uint8Array ? Buffer.from(value).toString("latin1") : value,
      ),
    ).not.toMatch(/xoxb-|xapp-/);
    expect(await readSlackAppSecrets(org.database, org.secretKey)).toMatchObject({
      botToken,
      appToken,
      teamId: "T0NORTHWIND",
      botUserId: "U0POLENBOT",
    });
  });

  it("trims pasted tokens and refuses malformed ones before asking Slack", async () => {
    const { org, calls } = await setup();
    const refused = [
      { botToken: "xoxp-1111-user-token", appToken },
      { botToken, appToken: "xoxb-not-an-app-token" },
      { botToken: "xoxb-has space", appToken },
      { botToken: `xoxb-${"a".repeat(600)}`, appToken },
      { botToken: "xoxb-", appToken },
      { botToken },
      { ...tokens, teamId: "T0NORTHWIND" },
    ];
    for (const payload of refused) {
      const answer = await org.call("davi", "PUT", "/admin/slack", payload);
      expect(answer).toEqual({ status: 400, json: { error: "invalid" } });
    }
    expect(calls).toEqual([]);
    const saved = await org.call("davi", "PUT", "/admin/slack", {
      botToken: ` ${botToken}\n`,
      appToken: `${appToken} `,
    });
    expect(saved.status).toBe(200);
    expect(calls.map((call) => call.authorization)).toEqual([`Bearer ${botToken}`, `Bearer ${appToken}`]);
  });

  it("says which token Slack refused and keeps nothing", async () => {
    const cases: [Partial<Record<string, SlackAnswer>>, string][] = [
      [{ "auth.test": { body: { ok: false, error: "invalid_auth" } } }, "slack_bot_token_refused"],
      [{ "auth.test": { body: { ...northwind, bot_id: undefined } } }, "slack_bot_token_refused"],
      [
        { "apps.connections.open": { body: { ok: false, error: "not_allowed_token_type" } } },
        "slack_app_token_refused",
      ],
    ];
    for (const [answers, error] of cases) {
      const { org, status } = await setup(answers);
      expect(await org.call("davi", "PUT", "/admin/slack", tokens)).toEqual({ status: 400, json: { error } });
      expect((await status()).configured).toBe(false);
    }
  });

  it("answers unavailable when Slack cannot be reached or answers nonsense", async () => {
    const answers: SlackAnswer[] = [
      "unreachable",
      { status: 503, body: {} },
      { status: 429, body: {} },
      { body: "<html>" },
    ];
    for (const answer of answers) {
      const { org, status } = await setup({ "auth.test": answer });
      expect(await org.call("davi", "PUT", "/admin/slack", tokens)).toEqual({
        status: 503,
        json: { error: "unavailable" },
      });
      expect((await status()).configured).toBe(false);
    }
  });

  it("replaces the tokens, removes them, and records each change without a token", async () => {
    const { org, status, events } = await setup();
    await org.call("davi", "PUT", "/admin/slack", tokens);
    await org.call("davi", "PUT", "/admin/slack", tokens);
    await org.call("davi", "PUT", "/admin/slack", { botToken: otherBotToken, appToken });
    expect(await status()).toMatchObject({ configured: true, teamId: "T0HARBOR", teamName: "Northwind Harbor" });
    expect((await readSlackAppSecrets(org.database, org.secretKey))?.botToken).toBe(otherBotToken);
    expect((await org.call("davi", "DELETE", "/admin/slack")).status).toBe(204);
    expect((await status()).configured).toBe(false);
    expect(await readSlackAppSecrets(org.database, org.secretKey)).toBeNull();
    expect(await org.call("davi", "DELETE", "/admin/slack")).toEqual({ status: 404, json: { error: "not_found" } });
    const recorded = await events();
    expect(recorded.map((event) => [event.action, event.object.label, event.detail])).toEqual([
      ["slack_app_removed", "Northwind Harbor", { team: "T0HARBOR" }],
      [
        "slack_app_configured",
        "Northwind Harbor",
        { team: "T0HARBOR", bot: "polen", replaced: true, from: "T0NORTHWIND" },
      ],
      ["slack_app_configured", "Northwind", { team: "T0NORTHWIND", bot: "polen", replaced: true }],
      ["slack_app_configured", "Northwind", { team: "T0NORTHWIND", bot: "polen", replaced: false }],
    ]);
    expect(recorded.every((event) => event.category === "settings")).toBe(true);
    expect(JSON.stringify(recorded)).not.toMatch(/xoxb-|xapp-/);
  });
});
