import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AnalysisResultBody } from "@polen/shared";
import { startTestEngine } from "../code/test-engine.ts";
import type { TurnRequest } from "../../chat/chat-service.ts";
import type { AreaContext } from "../context.ts";
import { registerAnalysis } from "./index.ts";
import { analysisRoutes } from "./routes.ts";
import { AnalysisRuns } from "./runs.ts";
import { analysisInstructions, attachedFiles, runPythonTool } from "./tool.ts";
import { brand } from "@polen/shared/brand";

const turn: TurnRequest = { webSearch: false, research: false };

const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const base64 = (text: string) => Buffer.from(text).toString("base64");

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function startRun(runs: AnalysisRuns, signal = new AbortController().signal) {
  return runs.execute({ conversationId: "chat_1", code: "print(1)", files: [], timeoutMs: 1000, signal });
}

const emptyResult: AnalysisResultBody = { stdout: "1\n", error: null, images: [], outputs: [] };

describe("analysis runs", () => {
  it("hands a run to one window only and takes the result from that window", async () => {
    const runs = new AnalysisRuns({ claimTimeoutMs: 1000, graceMs: 100 });
    const announced: string[] = [];
    runs.subscribe((run) => announced.push(run.id));
    const outcome = startRun(runs);
    const [id = ""] = announced;
    expect(runs.waiting().map((run) => run.id)).toEqual([id]);
    const claimed = runs.claim(id);
    expect(claimed?.run.code).toBe("print(1)");
    expect(runs.claim(id)).toBeNull();
    expect(runs.waiting()).toEqual([]);
    expect(runs.complete(id, "not-the-token", emptyResult)).toBe(false);
    expect(runs.complete(id, claimed?.token ?? "", emptyResult)).toBe(true);
    await expect(outcome).resolves.toEqual({ kind: "result", result: emptyResult });
  });

  it("gives up when no window takes the run, when it runs too long, and when the turn stops", async () => {
    const runs = new AnalysisRuns({ claimTimeoutMs: 20, graceMs: 10 });
    await expect(startRun(runs)).resolves.toEqual({ kind: "failed", reason: "no_window" });

    const slow = new AnalysisRuns({ claimTimeoutMs: 1000, graceMs: 10 });
    slow.subscribe((run) => {
      slow.claim(run.id);
    });
    const timed = slow.execute({
      conversationId: "chat_1",
      code: "while True: pass",
      files: [],
      timeoutMs: 20,
      signal: new AbortController().signal,
    });
    await expect(timed).resolves.toEqual({ kind: "failed", reason: "timeout" });

    const controller = new AbortController();
    const stopped = startRun(new AnalysisRuns({ claimTimeoutMs: 1000, graceMs: 10 }), controller.signal);
    controller.abort();
    await expect(stopped).resolves.toEqual({ kind: "failed", reason: "stopped" });
  });
});

describe("analysis routes", () => {
  it("claim once, then accept the result only with the claim token and a valid body", async () => {
    const runs = new AnalysisRuns({ claimTimeoutMs: 1000, graceMs: 100 });
    const app = analysisRoutes(runs);
    let id = "";
    runs.subscribe((run) => {
      id = run.id;
    });
    const outcome = startRun(runs);
    expect((await app.request("/runs/run_unknown/claim", { method: "POST" })).status).toBe(409);
    const claim = await app.request(`/runs/${id}/claim`, { method: "POST" });
    const { token } = (await claim.json()) as { token: string };
    expect((await app.request(`/runs/${id}/claim`, { method: "POST" })).status).toBe(409);

    const post = (body: unknown) =>
      app.request(`/runs/${id}/result`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post({ ...emptyResult, token: "wrong" })).status).toBe(404);
    const badName = { ...emptyResult, token, images: [{ name: "../escape.png", mime: "image/png", base64: tinyPng }] };
    expect((await post(badName)).status).toBe(400);
    expect((await post({ ...emptyResult, token })).status).toBe(200);
    await expect(outcome).resolves.toMatchObject({ kind: "result" });
  });
});

describe("run_python tool", () => {
  async function setup() {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-analysis-")));
    const { engine, close } = await startTestEngine(join(base, "data"));
    cleanups.push(async () => {
      await close();
      rmSync(base, { recursive: true, force: true });
    });
    const { repository, files } = engine.services;
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const sales = await files.save({
      name: "sales.csv",
      mime: "text/csv",
      bytes: Buffer.from("region,total\nnorth,10\n"),
    });
    await repository.insertMessage({
      conversationId: conversation.id,
      seq: 1,
      role: "user",
      parts: [
        { type: "attachment", fileId: sales.id, name: sales.name, mime: sales.mime, size: sales.size },
        { type: "text", text: "Totals by region, with a chart" },
      ],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    return { conversation, sales, repository, files };
  }

  it("runs on the attached files and returns the chart and safe downloads as attachments", async () => {
    const { conversation, sales, repository, files } = await setup();
    const runs = new AnalysisRuns({ claimTimeoutMs: 1000, graceMs: 100 });
    const tool = runPythonTool({ runs, files, repository });
    let seenFiles: string[] = [];
    runs.subscribe((run) => {
      const claimed = runs.claim(run.id);
      seenFiles = claimed?.run.files.map((file) => `${file.name}:${file.fileId}`) ?? [];
      runs.complete(run.id, claimed?.token ?? "", {
        stdout: "region  total\nnorth      10\n",
        error: null,
        images: [
          { name: "chart-1.png", mime: "image/png", base64: tinyPng },
          { name: "fake.png", mime: "image/png", base64: base64("<svg onload=alert(1)>") },
        ],
        outputs: [
          { name: "summary.csv", mime: "text/csv", base64: base64("region,total\nnorth,10\n") },
          { name: "page.html", mime: "text/html", base64: base64("<script>alert(1)</script>") },
        ],
      });
    });

    const result = await tool.run(
      { code: "import pandas as pd\nprint(pd.read_csv('/data/sales.csv'))" },
      { conversationId: conversation.id, signal: new AbortController().signal },
    );

    expect(seenFiles).toEqual([`sales.csv:${sales.id}`]);
    expect(result.isError).toBe(false);
    expect(result.output).toContain("Printed:\nregion  total");
    expect(result.output).toContain("Charts shown to the person: chart-1.png.");
    expect(result.output).toContain("Files given to the person: summary.csv, page.html.");
    expect(result.parts?.map((part) => (part.type === "attachment" ? [part.name, part.mime] : null))).toEqual([
      ["chart-1.png", "image/png"],
      ["summary.csv", "text/csv"],
      ["page.html", "application/octet-stream"],
    ]);
  });

  it("reports a Python error to the model and tells it when no window can run the code", async () => {
    const { conversation, repository, files } = await setup();
    const runs = new AnalysisRuns({ claimTimeoutMs: 1000, graceMs: 100 });
    const tool = runPythonTool({ runs, files, repository });
    const stop = runs.subscribe((run) => {
      const claimed = runs.claim(run.id);
      runs.complete(run.id, claimed?.token ?? "", {
        stdout: "",
        error: "KeyError: 'regoin'",
        images: [],
        outputs: [],
      });
    });
    const failed = await tool.run(
      { code: "df['regoin']" },
      { conversationId: conversation.id, signal: new AbortController().signal },
    );
    expect(failed).toMatchObject({ isError: true });
    expect(failed.output).toContain("Error:\nKeyError: 'regoin'");
    stop();

    const lonely = runPythonTool({ runs: new AnalysisRuns({ claimTimeoutMs: 10, graceMs: 10 }), files, repository });
    const nobody = await lonely.run(
      { code: "print(1)" },
      { conversationId: conversation.id, signal: new AbortController().signal },
    );
    expect(nobody).toMatchObject({ isError: true });
    expect(nobody.output).toContain(`No ${brand.name} window is open`);
  });

  it("lists the attached files in the instructions", async () => {
    const { conversation, repository } = await setup();
    const files = await attachedFiles(repository, conversation.id);
    expect(analysisInstructions(files)).toContain("Files attached to this conversation are in /data: sales.csv.");
    expect(analysisInstructions([])).toContain("No files are attached yet.");
  });

  it("puts a file a connector saved in /data, and not the files Python made", async () => {
    const { conversation, sales, repository, files } = await setup();
    const leads = await files.save({ name: "leads.csv", mime: "text/csv", bytes: Buffer.from("name\nLumen\n") });
    const chart = await files.save({ name: "chart.png", mime: "image/png", bytes: Buffer.from(tinyPng, "base64") });
    await repository.insertMessage({
      conversationId: conversation.id,
      seq: 2,
      role: "assistant",
      parts: [
        {
          type: "attachment",
          fileId: leads.id,
          name: leads.name,
          mime: leads.mime,
          size: leads.size,
          origin: "connector",
        },
        { type: "attachment", fileId: chart.id, name: chart.name, mime: chart.mime, size: chart.size },
      ],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const attached = await attachedFiles(repository, conversation.id);
    expect(attached.map((file) => file.fileId)).toEqual([sales.id, leads.id]);
  });
});

describe("run_python for company agents", () => {
  function contributorFor(autonomous: boolean) {
    const context = {
      config: { webDir: null },
      files: {},
      company: { me: async () => ({ autonomous }) },
      repository: {
        getConversation: async () => ({ kind: "chat" }),
        listMessages: async () => [],
      },
    } as unknown as AreaContext;
    const area = registerAnalysis(context);
    cleanups.push(async () => area.close?.());
    const contributor = area.contributors?.[0];
    if (!contributor) throw new Error("analysis has no contributor");
    return contributor;
  }

  it("is offered to a person, and not to an agent with no window to run it", async () => {
    const person = await contributorFor(false)("chat_1", turn);
    expect(person.tools.map((tool) => tool.definition.name)).toEqual(["run_python"]);
    const agent = await contributorFor(true)("chat_1", turn);
    expect(agent).toEqual({ instructions: [], tools: [] });
  });
});
