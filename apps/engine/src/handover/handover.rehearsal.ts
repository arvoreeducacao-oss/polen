import { describe, it, type TestContext } from "vitest";
import { identityHeaders, signIdentity } from "@polen/identity";
import { slotYieldPath } from "@polen/shared/handover";
import { WebSocket } from "ws";
import { sleep, slowModel, TestComputer, until, type SlowModel } from "./test-computer.ts";

async function computerWith(
  finished: TestContext["onTestFinished"],
  options: { model?: SlowModel; workbench?: boolean } = {},
): Promise<TestComputer> {
  const computer = await TestComputer.create(options.model?.port);
  finished(() => computer.close());
  if (options.workbench) await computer.startWorkbench();
  computer.startSlot("a");
  await computer.ready("a");
  return computer;
}

const active = (computer: TestComputer, slot: "a" | "b") =>
  until(async () => (await computer.state(slot))?.phase === "active");

const idOf = (body: Record<string, unknown>) => (body.conversation as { id: string }).id;

type Message = { role: string; status: string; parts: { type: string; text?: string }[] };

const textOf = (message: Message | undefined) =>
  (message?.parts ?? []).flatMap((part) => (part.type === "text" ? [part.text ?? ""] : [])).join("");

describe.concurrent("handing the computer over to a new engine", { timeout: 60_000 }, () => {
  it("answers every request while the engine changes and keeps what was written", async ({
    expect,
    onTestFinished,
  }) => {
    const computer = await computerWith(onTestFinished);
    const failed: number[] = [];
    const created: string[] = [];
    let on = true;
    const load = (async () => {
      const calls: Promise<void>[] = [];
      for (let turn = 0; on; turn += 1) {
        const write = turn % 4 === 0;
        calls.push(
          computer
            .call("a", write ? "POST" : "GET", "/api/conversations", write ? { kind: "chat" } : undefined)
            .then((answer) => {
              if (answer.status !== 200 && answer.status !== 201) failed.push(answer.status);
              if (answer.status === 201) created.push(idOf(answer.body));
            }),
        );
        await sleep(20);
      }
      await Promise.all(calls);
    })();
    await sleep(300);
    computer.startSlot("b");
    await until(async () => (await computer.state("b"))?.phase === "relaying");
    await computer.takeOver("b");
    await active(computer, "b");
    await sleep(500);
    on = false;
    await load;
    expect(failed).toEqual([]);
    expect(created.length).toBeGreaterThan(10);
    const kept = await Promise.all(created.map((id) => computer.call("b", "GET", `/api/conversations/${id}`)));
    expect(kept.every((answer) => answer.status === 200)).toBe(true);
    expect(await computer.state("a")).toMatchObject({ phase: "relaying", owner: "b" });
  });

  it("lets the answer in progress finish on the old engine first", async ({ expect, onTestFinished }) => {
    const words = Array.from({ length: 30 }, (_, index) => `word${index} `);
    const model = await slowModel(words);
    onTestFinished(() => void model.server.close());
    const computer = await computerWith(onTestFinished, { model });
    const chosen = await computer.connectModel("a");
    const id = idOf((await computer.call("a", "POST", "/api/conversations", { kind: "chat" })).body);
    const sent = await computer.call("a", "POST", `/api/conversations/${id}/messages`, { text: "Hi", model: chosen });
    expect(sent.status).toBeLessThan(300);
    computer.startSlot("b");
    await until(async () => (await computer.state("b"))?.phase === "relaying");
    await computer.takeOver("b");
    const waiting = await until(async () => {
      const state = await computer.state("b");
      return state?.waitingFor.length ? state : null;
    });
    expect(waiting).toMatchObject({ phase: "waiting", waitingFor: ["answer"] });
    model.finish();
    await active(computer, "b");
    const read = await computer.call("a", "GET", `/api/conversations/${id}`);
    const answer = (read.body.messages as Message[]).find((message) => message.role === "assistant");
    expect(answer?.status).toBe("done");
    expect(textOf(answer).trim()).toBe(words.join("").trim());
    const next = await computer.call("b", "POST", `/api/conversations/${id}/messages`, { text: "Again" });
    expect(next.status).toBeLessThan(300);
  });

  it("keeps an incognito chat open across the change", async ({ expect, onTestFinished }) => {
    const computer = await computerWith(onTestFinished);
    const made = await computer.call("a", "POST", "/api/conversations", { kind: "chat", incognito: true });
    computer.startSlot("b");
    await until(async () => (await computer.state("b"))?.phase === "relaying");
    await computer.takeOver("b");
    await active(computer, "b");
    expect((await computer.call("b", "GET", `/api/conversations/${idOf(made.body)}`)).status).toBe(200);
  });

  it("goes on with the old engine when the new one does not open", async ({ expect, onTestFinished }) => {
    const computer = await computerWith(onTestFinished);
    const id = idOf((await computer.call("a", "POST", "/api/conversations", { kind: "chat" })).body);
    computer.startSlot("b", { POLEN_MASTER_KEY: "short" });
    await until(async () => (await computer.state("b"))?.phase === "relaying");
    await computer.takeOver("b");
    const state = await until(async () => {
      const now = await computer.state("b");
      return now?.failure && now.phase === "relaying" ? now : null;
    });
    expect(state).toMatchObject({ phase: "relaying", owner: "a", failure: "engine_open_failed" });
    await active(computer, "a");
    expect((await computer.call("a", "GET", `/api/conversations/${id}`)).status).toBe(200);
  });

  it("comes back in the slot that owned the data after the whole computer restarts", async ({
    expect,
    onTestFinished,
  }) => {
    const computer = await computerWith(onTestFinished);
    computer.startSlot("b");
    await until(async () => (await computer.state("b"))?.phase === "relaying");
    await computer.takeOver("b");
    await active(computer, "b");
    for (const slot of ["a", "b"] as const) {
      const door = computer.doors[slot];
      await new Promise<void>((resolve) => {
        door?.once("exit", () => resolve());
        door?.kill("SIGKILL");
      });
    }
    await sleep(500);
    computer.startSlot("a");
    computer.startSlot("b");
    await active(computer, "b");
    expect(await computer.state("a")).toMatchObject({ phase: "relaying", owner: "b" });
    expect((await computer.call("a", "GET", "/api/health")).status).toBe(200);
  });

  it("waits for a terminal in use", async ({ expect, onTestFinished }) => {
    const computer = await computerWith(onTestFinished, { workbench: true });
    const conversation = { id: idOf((await computer.call("a", "POST", "/api/conversations", { kind: "chat" })).body) };
    const attached = await computer.call("a", "POST", `/api/code/conversations/${conversation.id}/folder`, {
      folderPath: computer.folder("garden"),
    });
    expect(attached.status).toBeLessThan(300);
    const opened = await computer.call("a", "POST", `/api/code/sessions/${conversation.id}/terminals`, {});
    const terminal = opened.body.terminal as { id: string } | undefined;
    if (!terminal) throw new Error(`no_terminal ${opened.status} ${JSON.stringify(opened.body)}`);
    const ticketPath = `/api/code/sessions/${conversation.id}/terminals/${terminal.id}/ticket`;
    const { ticket } = (await computer.call("a", "POST", ticketPath, {})).body as { ticket: string };
    const path = `/api/code/terminal-socket?ticket=${ticket}`;
    const socket = new WebSocket(`ws://127.0.0.1:${computer.ports.a}${path}`, {
      headers: computer.headers("GET", path),
    });
    let shown = "";
    socket.on("message", (data) => (shown += String(data)));
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    socket.send(JSON.stringify({ type: "input", data: "echo over-$((40+2))\r" }));
    await until(async () => shown.includes("over-42"));
    computer.startSlot("b");
    await until(async () => (await computer.state("b"))?.phase === "relaying");
    await computer.takeOver("b");
    await until(async () => (await computer.state("b"))?.waitingFor.includes("terminal"));
    expect(await computer.state("a")).toMatchObject({ phase: "active", owner: "a" });
    expect(socket.readyState).toBe(WebSocket.OPEN);
    await computer.call("a", "DELETE", `/api/code/sessions/${conversation.id}/terminals/${terminal.id}`);
    await active(computer, "b");
  });

  it("waits for a voice call and goes on when it ends", async ({ expect, onTestFinished }) => {
    const computer = await computerWith(onTestFinished);
    const call = new AbortController();
    const path = "/api/agent/voice/events";
    const events = await fetch(`http://127.0.0.1:${computer.ports.a}${path}`, {
      headers: computer.headers("GET", path),
      signal: call.signal,
    });
    expect(events.status).toBe(200);
    computer.startSlot("b");
    await until(async () => (await computer.state("b"))?.phase === "relaying");
    await computer.takeOver("b");
    await until(async () => (await computer.state("b"))?.waitingFor.includes("voice"));
    expect(await computer.state("a")).toMatchObject({ phase: "active", owner: "a" });
    call.abort();
    await active(computer, "b");
  });

  it("takes orders only from someone who holds the slot key and keeps local-only routes local", async ({
    expect,
    onTestFinished,
  }) => {
    const computer = await computerWith(onTestFinished);
    const signed = identityHeaders(
      signIdentity({ key: computer.key, method: "POST", target: slotYieldPath, person: null, computer: "moss-test" }),
    );
    const refused = await fetch(`http://127.0.0.1:${computer.ports.a}${slotYieldPath}`, {
      method: "POST",
      headers: { ...signed, "x-polen-slot-nonce": "abcdefghijklmnopqrstu" },
    });
    expect(refused.status).toBe(404);
    expect(await computer.state("a")).toMatchObject({ phase: "active" });
    expect((await computer.call("a", "POST", "/mcp/turn/session", {})).status).toBe(404);
  });
});
