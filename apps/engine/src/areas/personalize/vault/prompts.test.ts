import { afterEach, describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { ApprovalService } from "../../../approvals/service.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { openDatabase, type DatabaseHandle } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { SecretPrompts } from "./prompts.ts";
import { vaultRoutes } from "./routes.ts";
import { requestSecretTool, vaultContributor } from "./tools.ts";
import { SecretVault } from "./vault.ts";

const value = "nw_live_7f3a9c21e5b84d06";
const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});

async function setup(options: { waitMs?: number; autonomous?: boolean } = {}) {
  const handle = await openDatabase({ memory: true });
  handles.push(handle);
  const hub = new StreamHub();
  const approvals = new ApprovalService({
    db: handle.db,
    hub,
    allowEverything: async () => true,
    autonomous: async () => options.autonomous === true,
  });
  const vault = await SecretVault.open({ db: handle.db, keys: new MemoryKeyStore() });
  const prompts = new SecretPrompts({ approvals, vault, ...(options.waitMs ? { waitMs: options.waitMs } : {}) });
  const tool = requestSecretTool(prompts);
  const app = vaultRoutes({ vault, prompts });
  const streamed: Approval[] = [];
  hub.subscribe("conv_northwind", (event) => {
    if (event.type === "approval") streamed.push(event.approval);
  });
  const ask = (input: Record<string, unknown> = {}) =>
    tool.run(
      {
        name: "NORTHWIND_CRM_KEY",
        label: "Northwind CRM API key",
        reason: "To read December's deals",
        url: "https://crm.northwind.test/settings/api",
        ...input,
      },
      { conversationId: "conv_northwind", signal: new AbortController().signal },
    );
  const pending = async () => {
    await expect.poll(async () => (await approvals.listPending()).length).toBe(1);
    const [approval] = await approvals.listPending();
    if (!approval) throw new Error("no approval");
    return approval;
  };
  const call = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { "content-type": "application/json" } });
  return { handle, approvals, vault, ask, pending, call, streamed };
}

describe("asking for a secret in the chat", () => {
  it("shows a card with the name, label, reason and page, waits for the value and gives the model only the name", async () => {
    const { handle, ask, pending, call, streamed, vault } = await setup();

    const result = ask();
    const approval = await pending();
    expect(approval).toMatchObject({
      kind: "secret",
      status: "pending",
      sessionAllowed: false,
      secret: {
        name: "NORTHWIND_CRM_KEY",
        label: "Northwind CRM API key",
        reason: "To read December's deals",
        url: "https://crm.northwind.test/settings/api",
        refused: false,
      },
    });

    const response = await call(`/requests/${approval.id}`, { method: "POST", body: JSON.stringify({ value }) });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(value);

    const done = await result;
    expect(done.isError).toBe(false);
    expect(done.output).toContain("NORTHWIND_CRM_KEY");
    expect(done.output).not.toContain(value);
    expect(vault.value("NORTHWIND_CRM_KEY")).toBe(value);
    expect(streamed.at(-1)?.status).toBe("allowed");
    expect(JSON.stringify(streamed)).not.toContain(value);
    const rows = await handle.client.execute("SELECT * FROM approvals");
    expect(JSON.stringify(rows.rows)).not.toContain(value);
  });

  it("never takes allow-everything or a plain allow as an answer, only the value", async () => {
    const { approvals, ask, pending } = await setup();

    const result = ask();
    const approval = await pending();
    expect(await approvals.decide(approval.id, "allow_once")).toBeNull();
    expect(await approvals.decide(approval.id, "deny")).toMatchObject({ status: "denied" });

    const done = await result;
    expect(done.isError).toBe(true);
    expect(done.output).toContain("chose not to give NORTHWIND_CRM_KEY now");
  });

  it("drops a page address that is not http or https", async () => {
    const { ask, pending, approvals } = await setup();

    void ask({ url: "javascript:alert(1)" });
    const approval = await pending();

    expect(approval.secret?.url).toBeNull();
    await approvals.decide(approval.id, "deny");
  });

  it("gives up when nobody answers in time", async () => {
    const { ask, approvals } = await setup({ waitMs: 50 });

    const done = await ask();

    expect(done.isError).toBe(true);
    expect(done.output).toContain("Nobody answered");
    expect(await approvals.listPending()).toEqual([]);
  });

  it("does not ask again for a key already in the vault, unless the service refused it", async () => {
    const { ask, approvals, vault, pending, call } = await setup();
    await vault.save({ name: "NORTHWIND_CRM_KEY", value, label: "Northwind CRM API key", origin: "asked" });

    const kept = await ask();
    expect(kept.isError).toBe(false);
    expect(kept.output).toContain("already in the vault");
    expect(await approvals.listPending()).toEqual([]);

    const result = ask({ refused: true });
    const approval = await pending();
    expect(approval.secret?.refused).toBe(true);
    await call(`/requests/${approval.id}`, {
      method: "POST",
      body: JSON.stringify({ value: "nw_live_replaced_0001" }),
    });
    expect((await result).isError).toBe(false);
    expect(vault.value("NORTHWIND_CRM_KEY")).toBe("nw_live_replaced_0001");
  });

  it("says nobody can type a secret in a conversation that runs on its own", async () => {
    const { ask, approvals } = await setup({ autonomous: true });

    const done = await ask();

    expect(done.isError).toBe(true);
    expect(done.output).toContain("No one can type a secret");
    expect(await approvals.listPending()).toEqual([]);
  });

  it("refuses a name that is not an environment variable name", async () => {
    const { ask } = await setup();

    const done = await ask({ name: "northwind key" });

    expect(done.isError).toBe(true);
    expect(done.output).toContain("Invalid input");
  });

  it("tells every chat to ask through the card and which names the vault holds", async () => {
    const { vault, approvals } = await setup();
    await vault.save({ name: "GITHUB_TOKEN", value, label: "GitHub token", origin: "asked" });
    const prompts = new SecretPrompts({ approvals, vault });

    const contributed = await vaultContributor({ vault, prompts })("conv_northwind", {} as never);

    expect(contributed.tools.map((tool) => tool.definition.name)).toEqual(["request_secret"]);
    expect(contributed.instructions.join("\n")).toContain("GITHUB_TOKEN");
    expect(contributed.instructions.join("\n")).not.toContain(value);
  });
});

describe("the vault routes", () => {
  it("lists names, labels and dates, never values", async () => {
    const { vault, call } = await setup();
    await vault.save({ name: "NORTHWIND_CRM_KEY", value, label: "Northwind CRM API key", origin: "asked" });

    const response = await call("/");
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).toContain("NORTHWIND_CRM_KEY");
    expect(text).not.toContain(value);
  });

  it("replaces and deletes a key, and says when it is not there", async () => {
    const { vault, call } = await setup();
    await vault.save({ name: "NORTHWIND_CRM_KEY", value, label: "Northwind CRM API key", origin: "asked" });

    const replaced = await call("/NORTHWIND_CRM_KEY", {
      method: "PUT",
      body: JSON.stringify({ value: "nw_live_replaced_0001" }),
    });
    expect(replaced.status).toBe(200);
    expect(await replaced.text()).not.toContain("nw_live_replaced_0001");
    expect(vault.value("NORTHWIND_CRM_KEY")).toBe("nw_live_replaced_0001");

    expect((await call("/NORTHWIND_CRM_KEY", { method: "DELETE" })).status).toBe(200);
    expect(vault.list()).toEqual([]);
    expect((await call("/NORTHWIND_CRM_KEY", { method: "DELETE" })).status).toBe(404);
    expect((await call("/MISSING_KEY", { method: "PUT", body: JSON.stringify({ value }) })).status).toBe(404);
    expect((await call("/bad-name", { method: "DELETE" })).status).toBe(400);
  });

  it("refuses a value for a request that is not waiting", async () => {
    const { call } = await setup();

    const response = await call("/requests/apr_missing", { method: "POST", body: JSON.stringify({ value }) });

    expect(response.status).toBe(404);
  });

  it("refuses an empty value", async () => {
    const { ask, pending, call, approvals } = await setup();
    void ask();
    const approval = await pending();

    const response = await call(`/requests/${approval.id}`, { method: "POST", body: JSON.stringify({ value: "" }) });

    expect(response.status).toBe(400);
    await approvals.decide(approval.id, "deny");
  });
});
