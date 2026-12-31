import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deriveSlotKey } from "@polen/identity/handover";
import type { SlotName } from "@polen/shared/handover";
import { EngineDoor } from "./door.ts";
import type { EngineProcess, LoadedEngine } from "./engine-process.ts";
import { SlotLedgerFile } from "./ledger.ts";
import { until } from "./test-computer.ts";

class PretendEngine implements EngineProcess {
  readonly socketPath: string;
  readonly name: string;
  readonly opened: boolean[] = [];
  reasons: string[] = [];
  workbench = true;
  opens: () => Promise<void> = async () => undefined;
  answers: (path: string) => Promise<string> = async () => this.name;
  private server: Server | null = null;
  private lost: () => void = () => undefined;

  constructor(folder: string, name: string) {
    this.name = name;
    this.socketPath = join(folder, `${name}.sock`);
  }

  async load(): Promise<LoadedEngine> {
    return { workbench: this.workbench };
  }

  async open(options: { resumed: boolean }): Promise<void> {
    await this.opens();
    this.opened.push(options.resumed);
    const server = createServer((request, response) => {
      if (request.url === "/stream") {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write("data: hello\n\n");
        return;
      }
      void this.answers(request.url ?? "/").then((text) => response.end(text));
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(this.socketPath, resolve));
  }

  async busy(): Promise<string[]> {
    return this.reasons;
  }

  async closeWhenIdle(): Promise<string[]> {
    if (this.reasons.length === 0) await this.stop();
    return this.reasons;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  onLost(listener: () => void): void {
    this.lost = listener;
  }

  crash(): void {
    this.lost();
  }
}

type Side = { door: EngineDoor; engine: PretendEngine; server: Server; url: string; lost: number };

const quick = { retryMs: 20, drainMs: 200, openMs: 300, takeMs: 400, holdMs: 2_000, relayMs: 300 };

describe("the door in front of each engine", () => {
  let folder: string;
  let sides: Record<SlotName, Side>;

  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), "polen-door-"));
    const key = deriveSlotKey(randomBytes(32));
    const servers = { a: createServer(), b: createServer() };
    for (const server of Object.values(servers))
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (slot: SlotName) => (servers[slot].address() as AddressInfo).port;
    const side = (slot: SlotName): Side => {
      const engine = new PretendEngine(folder, `engine-${slot}`);
      const made: Side = {
        engine,
        server: servers[slot],
        url: `http://127.0.0.1:${port(slot)}`,
        lost: 0,
        door: new EngineDoor({
          slot,
          peer: { host: "127.0.0.1", port: port(slot === "a" ? "b" : "a") },
          key,
          computer: "moss-test",
          engine,
          ledger: new SlotLedgerFile(folder),
          times: quick,
          log: () => undefined,
          onLost: () => (made.lost += 1),
        }),
      };
      servers[slot].on("request", (request, response) => void made.door.handle(request, response));
      return made;
    };
    sides = { a: side("a"), b: side("b") };
    await sides.a.door.start();
    await sides.b.door.start();
  });

  afterEach(async () => {
    for (const { door, server } of Object.values(sides)) {
      await door.close();
      server.closeAllConnections();
      server.close();
    }
    rmSync(folder, { recursive: true, force: true });
  });

  const ask = async (slot: SlotName, path = "/") => (await fetch(`${sides[slot].url}${path}`)).text();

  it("sends every request to the engine that owns the data, from either side", async () => {
    expect([await ask("a"), await ask("b")]).toEqual(["engine-a", "engine-a"]);
    await sides.b.door.takeOver();
    expect([await ask("a"), await ask("b")]).toEqual(["engine-b", "engine-b"]);
    expect(sides.b.engine.opened).toEqual([true]);
    await sides.a.door.takeOver();
    expect([await ask("a"), await ask("b")]).toEqual(["engine-a", "engine-a"]);
  });

  it("holds a request that arrives in the middle of the change", async () => {
    let open = () => undefined as void;
    const allowed = new Promise<void>((resolve) => (open = resolve));
    sides.b.engine.opens = () => allowed;
    const taking = sides.b.door.takeOver();
    await until(async () => sides.a.door.state().phase === "yielded");
    const asked = ask("a");
    open();
    await taking;
    expect(await asked).toBe("engine-b");
  });

  it("brings back a request the new side had sent to the old side just before the change", async () => {
    let open = () => undefined as void;
    const allowed = new Promise<void>((resolve) => (open = resolve));
    sides.b.engine.opens = () => allowed;
    const taking = sides.b.door.takeOver();
    await until(async () => sides.a.door.state().phase === "yielded");
    const sentByB = fetch(sides.a.url, { headers: { "x-polen-slot-relayed": "1" } });
    open();
    await taking;
    expect(await (await sentByB).text()).toBe("engine-b");
  });

  it("does not yield while a request is still being answered", async () => {
    let answer = (_: string) => undefined as void;
    sides.a.engine.answers = () => new Promise((resolve) => (answer = resolve));
    const slow = ask("a");
    await until(async () => (await sides.a.door.yield()).busy.includes("request"));
    expect(sides.a.door.state().phase).toBe("active");
    answer("late");
    expect(await slow).toBe("late");
  });

  it("ends open streams cleanly so the page connects again", async () => {
    const stream = await fetch(`${sides.a.url}/stream`);
    const reading = stream.text();
    await sides.b.door.takeOver();
    expect(await reading).toBe("data: hello\n\n");
  });

  it("goes on when the new engine dies after the old one yielded", async () => {
    expect(await sides.a.door.yield()).toEqual({ yielded: true, busy: [] });
    const asked = ask("a");
    expect(await asked).toBe("engine-a");
    expect(sides.a.engine.opened).toEqual([false, true]);
    expect(sides.a.door.state()).toMatchObject({ phase: "active", owner: "a" });
  });

  it("goes on when the new engine takes too long to open", async () => {
    sides.b.engine.opens = () => new Promise(() => undefined);
    await sides.b.door.takeOver();
    expect(sides.b.door.state()).toMatchObject({ phase: "relaying", failure: "engine_open_timeout" });
    expect(await ask("b")).toBe("engine-a");
  });

  it("leaves the old engine in place when the running workbench is too old for the new one", async () => {
    sides.b.engine.workbench = false;
    await sides.b.door.takeOver();
    expect(sides.b.door.state()).toMatchObject({ phase: "relaying", failure: "workbench_outdated" });
    expect(sides.a.door.state().phase).toBe("active");
  });

  it("asks for a restart when the engine in use is lost", () => {
    sides.a.engine.crash();
    expect(sides.a.lost).toBe(1);
  });

  it("never passes a request around in circles", async () => {
    new SlotLedgerFile(folder).write("b");
    await sides.a.door.yield();
    await sides.a.door.resume();
    expect(sides.a.door.state().phase).toBe("relaying");
    expect((await fetch(sides.a.url)).status).toBe(503);
  });
});
