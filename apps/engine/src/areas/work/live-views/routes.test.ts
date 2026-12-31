import { afterEach, describe, expect, it } from "vitest";
import type { LiveViewPart, MessagePart } from "@polen/shared";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactRepository } from "../artifacts/repository.ts";
import { sheetNameFor } from "./routes.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const salesView: LiveViewPart = {
  type: "live_view",
  id: "lv_sales",
  status: "ready",
  title: "Northwind sales by region",
  html: "<h3>Sales</h3><div id=chart></div><script>polen.setState('North', { region: 'North' })</script>",
  table: {
    columns: ["Region", "Sold", "Goal"],
    rows: [
      ["North", 1200, 1000],
      ["South", 800, 900],
      ["=SUM(1)", 1, 1],
    ],
  },
  source: "Northwind CRM",
};

async function setup(parts: MessagePart[] = [{ type: "text", text: "Here it is." }, salesView]) {
  current = await testEngine();
  const repository = current.engine.services.repository;
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const message = await repository.insertMessage({
    conversationId: conversation.id,
    seq: 0,
    role: "assistant",
    parts,
    status: "done",
    model: null,
    modelLabel: null,
    connectionLabel: null,
    compareGroup: null,
  });
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const path = (viewId = "lv_sales", conversationId = conversation.id) =>
    `/api/live-views/${conversationId}/${message.id}/${viewId}/artifact`;
  return { ...current, repository, conversation, message, artifacts, path };
}

describe("live view routes", () => {
  it("open a live view as a spreadsheet once and keep the link on the view", async () => {
    const { send, path, artifacts, repository, message } = await setup();
    const first = await send(path(), "POST", { shape: "sheet" });
    expect(first.status).toBe(200);
    const created = (await first.json()) as { artifactId: string; version: number };
    const artifact = await artifacts.get(created.artifactId);
    expect(artifact).toEqual(expect.objectContaining({ kind: "spreadsheet", title: "Northwind sales by region" }));
    const content = (await artifacts.version(created.artifactId, created.version))?.content ?? "";
    const workbook = JSON.parse(content) as { sheets: { name: string }[] };
    expect(workbook.sheets[0]?.name).toBe("Northwind sales by region");
    expect(content).toContain("North");
    expect(content).not.toMatch(/"formula":\s*"=?SUM\(1\)"/);
    const stored = await repository.getMessage(message.id);
    expect(stored?.parts.find((part) => part.type === "live_view")).toEqual(
      expect.objectContaining({ sheetArtifactId: created.artifactId }),
    );
    const again = (await (await send(path(), "POST", { shape: "sheet" })).json()) as { artifactId: string };
    expect(again.artifactId).toBe(created.artifactId);
  });

  it("save a live view as a page that keeps working without the chat bridge", async () => {
    const { send, path, artifacts } = await setup();
    const response = await send(path(), "POST", { shape: "page" });
    const created = (await response.json()) as { artifactId: string; version: number };
    const version = await artifacts.version(created.artifactId, created.version);
    expect((await artifacts.get(created.artifactId))?.kind).toBe("html");
    expect(version?.content).toContain("__polenLiveView.setState('North'");
    expect(version?.content).not.toMatch(/[^_]polen\.setState/);
    expect(version?.content).toContain("<title>Northwind sales by region</title>");
  });

  it("refuse a view that is not ready, not in the conversation or has no table for a sheet", async () => {
    const building: LiveViewPart = { ...salesView, id: "lv_building", status: "building" };
    const noTable: LiveViewPart = { ...salesView, id: "lv_plain", table: null };
    const { send, path } = await setup([salesView, building, noTable]);
    expect((await send(path("lv_building"), "POST", { shape: "page" })).status).toBe(404);
    expect((await send(path("lv_missing"), "POST", { shape: "page" })).status).toBe(404);
    expect((await send(path("lv_sales", "conv_other"), "POST", { shape: "page" })).status).toBe(404);
    expect((await send(path("lv_plain"), "POST", { shape: "sheet" })).status).toBe(400);
    expect((await send(path(), "POST", { shape: "pdf" })).status).toBe(400);
    expect((await send(path(), "POST", { shape: "page", extra: true })).status).toBe(400);
  });

  it("name sheets within the spreadsheet limits", () => {
    expect(sheetNameFor("Sales: North/South [2026]")).toBe("Sales North South 2026");
    expect(sheetNameFor("'''")).toBe("Data");
    expect(sheetNameFor("A".repeat(60))).toHaveLength(31);
  });
});
