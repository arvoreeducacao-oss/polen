import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, request } from "./api.ts";
import {
  computerState,
  computerStateOf,
  resetComputerForTests,
  setComputerState,
  startingProbeMs,
  unavailableProbeMs,
  waitForComputer,
  type ComputerState,
} from "./computer.ts";

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fakeFetch(answers: Response[]) {
  const calls: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push({ path, body: init.body });
    const next = answers.shift();
    if (!next) throw new Error("no answer left");
    return next;
  });
  return calls;
}

let probeAnswers: (ComputerState | null)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  probeAnswers = [];
  resetComputerForTests(async () => probeAnswers.shift() ?? null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetComputerForTests();
});

describe("the gateway codes for a computer that is not ready", () => {
  it("maps starting and unavailable and ignores every other code", () => {
    expect(computerStateOf("computer_starting")).toBe("starting");
    expect(computerStateOf("computer_unavailable")).toBe("unavailable");
    expect(computerStateOf("not_found")).toBeNull();
  });
});

describe("a call made while the computer starts", () => {
  it("waits for the computer and reads again once it is on", async () => {
    const calls = fakeFetch([
      reply(503, { error: "computer_starting" }),
      reply(200, { conversations: [{ id: "chat_1" }] }),
    ]);
    probeAnswers = ["starting", "ready"];

    const read = request<{ conversations: { id: string }[] }>("/api/conversations");
    await vi.advanceTimersByTimeAsync(0);
    expect(computerState()).toBe("starting");

    await vi.advanceTimersByTimeAsync(startingProbeMs);
    expect(computerState()).toBe("starting");
    await vi.advanceTimersByTimeAsync(startingProbeMs);

    await expect(read).resolves.toEqual({ conversations: [{ id: "chat_1" }] });
    expect(calls.map((call) => call.path)).toEqual(["/api/conversations", "/api/conversations"]);
    expect(computerState()).toBe("ready");
  });

  it("hands a send back at once, so the message stays in the box", async () => {
    const calls = fakeFetch([reply(503, { error: "computer_starting" })]);

    await expect(
      request("/api/conversations", { method: "POST", body: JSON.stringify({ kind: "chat" }) }),
    ).rejects.toMatchObject({ code: "computer_starting" });
    expect(calls).toHaveLength(1);
    expect(computerState()).toBe("starting");
  });

  it("gives up with the starting error when the computer does not come up in time", async () => {
    fakeFetch([reply(503, { error: "computer_starting" })]);

    const read = request("/api/approvals").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(4 * 60_000);

    const error = await read;
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("computer_starting");
  });
});

describe("a computer that does not answer", () => {
  it("fails the call at once and keeps checking every few seconds", async () => {
    fakeFetch([reply(502, { error: "computer_unavailable" })]);
    probeAnswers = ["unavailable", "ready"];

    await expect(request("/api/me")).rejects.toMatchObject({ code: "computer_unavailable" });
    expect(computerState()).toBe("unavailable");

    await vi.advanceTimersByTimeAsync(unavailableProbeMs);
    expect(computerState()).toBe("unavailable");
    await vi.advanceTimersByTimeAsync(unavailableProbeMs);
    expect(computerState()).toBe("ready");
  });

  it("stops a waiting call as soon as the computer is reported unavailable", async () => {
    setComputerState("starting");
    const waiting = waitForComputer(60_000);
    setComputerState("unavailable");
    await expect(waiting).resolves.toBe(false);
  });
});
