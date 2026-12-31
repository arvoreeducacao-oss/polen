import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LastChatModel } from "@polen/shared";
import { ConnectionService } from "../../../connections/service.ts";
import { openDatabase } from "../../../db/client.ts";
import { connections, usageEvents } from "../../../db/schema.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { SettingsService } from "../../../settings/service.ts";
import { lastChatModelKey } from "../../../chat/new-chat-model.ts";
import { localDay, monthDays, UsageService, worstSpendState } from "./service.ts";

async function setup() {
  const { db } = await openDatabase({ memory: true });
  const connectionService = new ConnectionService({
    db,
    keys: new MemoryKeyStore(),
    workRoot: join(mkdtempSync(join(tmpdir(), "polen-usage-")), "work"),
  });
  const base = { baseUrl: null, account: null, status: "ready" as const, errorCode: null, limitResetsAt: null };
  await db.insert(connections).values([
    {
      ...base,
      id: "con_key",
      provider: "anthropic",
      kind: "api_key",
      label: "Anthropic",
      usageWindow: null,
      position: 0,
      modelsJson: null,
      createdAt: "2026-11-01T00:00:00.000Z",
    },
    {
      ...base,
      id: "con_plan",
      provider: "claude_code",
      kind: "plan",
      label: "Claude plan",
      usageWindow: null,
      position: 1,
      modelsJson: null,
      createdAt: "2026-11-01T00:00:00.000Z",
    },
  ]);
  const settings = new SettingsService(db);
  const usage = new UsageService({ db, settings, connections: connectionService });
  const record = (values: { connectionId: string; costMicros: number | null; createdAt: string; modelId?: string }) =>
    db.insert(usageEvents).values({
      id: `use_${Math.random().toString(36).slice(2)}`,
      modelId: values.modelId ?? "claude-haiku-5-5",
      purpose: "chat",
      inputTokens: 100,
      outputTokens: 50,
      connectionId: values.connectionId,
      costMicros: values.costMicros,
      createdAt: values.createdAt,
    });
  return { usage, record, settings };
}

const now = new Date().toISOString();

describe("localDay", () => {
  it("uses the time zone of the person", () => {
    expect(localDay("2026-11-01T01:00:00.000Z", "America/Sao_Paulo")).toBe("2026-10-31");
    expect(localDay("2026-11-01T01:00:00.000Z", "UTC")).toBe("2026-11-01");
  });

  it("lists every day of the month", () => {
    expect(monthDays("2026-02")).toHaveLength(28);
    expect(monthDays("2026-11").at(-1)).toBe("2026-11-30");
  });
});

describe("UsageService.report", () => {
  it("adds spend by day, by AI and by model, and counts only keys toward the limit", async () => {
    const { usage, record } = await setup();
    await usage.updateLimits({ monthlyMicros: 10_000_000 });
    await record({ connectionId: "con_key", costMicros: 2_000_000, createdAt: "2026-11-03T12:00:00.000Z" });
    await record({ connectionId: "con_key", costMicros: 1_000_000, createdAt: "2026-11-03T13:00:00.000Z" });
    await record({ connectionId: "con_plan", costMicros: null, createdAt: "2026-11-04T12:00:00.000Z" });
    await record({ connectionId: "con_key", costMicros: 5_000_000, createdAt: "2026-10-30T12:00:00.000Z" });

    const report = await usage.report("2026-11", "UTC");

    expect(report.keys).toEqual({ spentMicros: 3_000_000, limitMicros: 10_000_000, state: "ok" });
    expect(report.days.find((day) => day.day === "2026-11-03")?.costMicros).toBe(3_000_000);
    expect(report.connections.find((item) => item.connectionId === "con_plan")?.inputTokens).toBe(100);
    const planModel = report.models.find((model) => model.connectionId === "con_plan");
    expect(planModel?.costMicros).toBeNull();
    expect(report.models[0]).toMatchObject({ connectionId: "con_key", replies: 2, costMicros: 3_000_000 });
  });
});

describe("UsageService.guard", () => {
  it("blocks a key at the limit and leaves plans alone", async () => {
    const { usage, record } = await setup();
    await usage.updateLimits({ monthlyMicros: 1_000_000 });
    await record({ connectionId: "con_key", costMicros: 1_000_000, createdAt: now });

    const keyVerdict = await usage.guard({
      conversationId: "cnv_1",
      model: { connectionId: "con_key", modelId: "claude-haiku-5-5" },
    });
    const planVerdict = await usage.guard({
      conversationId: "cnv_1",
      model: { connectionId: "con_plan", modelId: "claude-haiku-5-5" },
    });

    expect(keyVerdict).toEqual({ block: "spend_limit" });
    expect(planVerdict).toBeNull();
  });

  it("warns once per chat near the limit of one key", async () => {
    const { usage, record } = await setup();
    await usage.updateLimits({ connection: { connectionId: "con_key", micros: 1_000_000 } });
    await record({ connectionId: "con_key", costMicros: 850_000, createdAt: now });
    const model = { connectionId: "con_key", modelId: "claude-haiku-5-5" };

    const first = await usage.guard({ conversationId: "cnv_1", model });
    const second = await usage.guard({ conversationId: "cnv_1", model });

    expect(first).toMatchObject({ notice: { code: "spend_warning", fromLabel: "$0.85", toLabel: "$1.00" } });
    expect(second).toBeNull();
  });

  it("drops a key limit when it is cleared", async () => {
    const { usage } = await setup();
    await usage.updateLimits({ connection: { connectionId: "con_key", micros: 1_000_000 } });
    const limits = await usage.updateLimits({ connection: { connectionId: "con_key", micros: null } });
    expect(limits.perConnection).toEqual({});
  });
});

describe("UsageService.spendStates", () => {
  it("says nothing when no limit is set", async () => {
    const { usage, record } = await setup();
    await record({ connectionId: "con_key", costMicros: 5_000_000, createdAt: now });
    expect(await usage.spendStates()).toEqual(new Map());
  });

  it("gives each key the worse of the keys limit and its own, and leaves plans out", async () => {
    const { usage, record } = await setup();
    await usage.updateLimits({ monthlyMicros: 10_000_000 });
    await usage.updateLimits({ connection: { connectionId: "con_key", micros: 1_000_000 } });
    await record({ connectionId: "con_key", costMicros: 850_000, createdAt: now });
    expect(await usage.spendStates()).toEqual(new Map([["con_key", "warning"]]));

    await record({ connectionId: "con_key", costMicros: 200_000, createdAt: now });
    expect(await usage.spendStates()).toEqual(new Map([["con_key", "blocked"]]));
  });

  it("orders states from none to blocked", () => {
    expect(worstSpendState("ok", "warning")).toBe("warning");
    expect(worstSpendState("blocked", "none")).toBe("blocked");
    expect(worstSpendState("none", "ok")).toBe("ok");
  });
});

describe("chat model chosen in settings", () => {
  it("becomes the model the next new chat opens with", async () => {
    const { usage, settings } = await setup();
    const chosen = { connectionId: "con_key", modelId: "claude-haiku-5-5" };
    await usage.setJob("chat", chosen);
    expect((await settings.read(lastChatModelKey, LastChatModel)).model).toEqual(chosen);
    await usage.setJob("titles", { connectionId: "con_key", modelId: "claude-sonnet-5-5" });
    expect((await settings.read(lastChatModelKey, LastChatModel)).model).toEqual(chosen);
  });
});
