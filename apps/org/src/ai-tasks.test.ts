import { afterEach, describe, expect, it } from "vitest";
import { CompanyAiTasksView, CompanyEventPage, MyCompany } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const key = "sk-northwind-example-0123456789";
const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

async function setup() {
  const org = await openTestOrg({
    people: ["iara", "caio", "davi"],
    fixedAdmins: ["davi"],
    upstream: {
      fetch: (async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: "claude-opus-5-5", display_name: "Opus 5.5" },
              { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" },
              { id: "text-embedding-3-small", display_name: "Embedding" },
            ],
          }),
        )) as unknown as typeof fetch,
    },
  });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  const iara = (await me("iara")).person.id;
  const product = String((await org.call("davi", "POST", "/admin/groups", { name: "Product" })).json.id);
  await org.call("davi", "POST", `/admin/groups/${product}/members`, { add: [iara], remove: [] });
  const connection = String(
    (await org.call("davi", "POST", "/admin/connections", { provider: "anthropic", key, audience: { everyone: true } }))
      .json.id,
  );
  const tasks = async () => CompanyAiTasksView.parse((await org.call("davi", "GET", "/admin/ai-tasks")).json).tasks;
  return { org, me, product, connection, tasks };
}

describe("which AI does what for the company", () => {
  it("starts with no choice, and only admins change it", async () => {
    const { org, connection, tasks } = await setup();
    expect(await tasks()).toEqual({});
    const change = { model: { connectionId: connection, modelId: "claude-sonnet-5-5" } };
    expect((await org.call("iara", "PUT", "/admin/ai-tasks/slides_design", change)).status).toBe(403);
    expect((await org.call("davi", "PUT", "/admin/ai-tasks/slides_design", change)).json).toEqual({
      tasks: { slides_design: { connectionId: connection, modelId: "claude-sonnet-5-5" } },
    });
  });

  it("refuses an unknown kind, a model the company does not offer and a model that is not for chat", async () => {
    const { org, connection } = await setup();
    const sonnet = { model: { connectionId: connection, modelId: "claude-sonnet-5-5" } };
    expect((await org.call("davi", "PUT", "/admin/ai-tasks/dance", sonnet)).status).toBe(404);
    expect(
      (await org.call("davi", "PUT", "/admin/ai-tasks/code", { model: { connectionId: connection, modelId: "gpt-9" } }))
        .status,
    ).toBe(400);
    expect(
      (
        await org.call("davi", "PUT", "/admin/ai-tasks/code", {
          model: { connectionId: connection, modelId: "text-embedding-3-small" },
        })
      ).status,
    ).toBe(400);
    expect((await org.call("davi", "PUT", "/admin/ai-tasks/code", { model: "opus" })).status).toBe(400);
  });

  it("goes back to automatic when the choice is cleared, and records every change", async () => {
    const { org, connection, tasks } = await setup();
    await org.call("davi", "PUT", "/admin/ai-tasks/code", {
      model: { connectionId: connection, modelId: "claude-opus-5-5" },
    });
    await org.call("davi", "PUT", "/admin/ai-tasks/code", { model: null });
    expect(await tasks()).toEqual({});
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=10")).json);
    const changes = events.events.filter((event) => event.action === "ai_tasks_changed");
    expect(changes.map((event) => [event.object.id, event.detail.from, event.detail.to])).toEqual([
      ["code", `${connection}/claude-opus-5-5`, "automatic"],
      ["code", "automatic", `${connection}/claude-opus-5-5`],
    ]);
  });

  it("gives each person only the choices they can use", async () => {
    const { org, me, product, connection } = await setup();
    const opus = encodeURIComponent(`model:${connection}:claude-opus-5-5`);
    await org.call("davi", "PUT", `/admin/models/${opus}`, { audience: { everyone: false, groupIds: [product] } });
    await org.call("davi", "PUT", "/admin/ai-tasks/code", {
      model: { connectionId: connection, modelId: "claude-opus-5-5" },
    });
    await org.call("davi", "PUT", "/admin/ai-tasks/writing", {
      model: { connectionId: connection, modelId: "claude-sonnet-5-5" },
    });
    expect((await me("iara")).aiTasks).toEqual({
      code: { connectionId: connection, modelId: "claude-opus-5-5" },
      writing: { connectionId: connection, modelId: "claude-sonnet-5-5" },
    });
    expect((await me("caio")).aiTasks).toEqual({ writing: { connectionId: connection, modelId: "claude-sonnet-5-5" } });
  });

  it("drops the choices of a connection that is removed", async () => {
    const { org, connection, tasks } = await setup();
    await org.call("davi", "PUT", "/admin/ai-tasks/code", {
      model: { connectionId: connection, modelId: "claude-opus-5-5" },
    });
    await org.call("davi", "DELETE", `/admin/connections/${connection}`);
    expect(await tasks()).toEqual({});
  });
});
