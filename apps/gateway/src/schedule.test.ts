import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { computerHeader, deriveComputerKey, identityHeaders, signIdentity } from "@polen/identity";
import type { ComputerSchedule } from "@polen/shared";
import type { ComputerTarget, Computers, OpenResult } from "./computers.ts";
import { bodyDigest } from "./internal.ts";
import { createScheduleRoute } from "./schedule.ts";

const master = randomBytes(32);
const computer = "moss-0a1b2c3d4e5f60718293";
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

class RecordingComputers implements Computers {
  reports: { name: string; schedule: ComputerSchedule }[] = [];
  nameFor(): string {
    return computer;
  }
  async open(): Promise<OpenResult> {
    return { state: "failed", name: computer };
  }
  async running(): Promise<ComputerTarget | null> {
    return null;
  }
  touch(): void {
    return;
  }
  report(name: string, schedule: ComputerSchedule): void {
    this.reports.push({ name, schedule });
  }
  async ownerOf(): Promise<null> {
    return null;
  }
  async list(): Promise<[]> {
    return [];
  }
  close(): void {
    return;
  }
}

async function setup() {
  const computers = new RecordingComputers();
  const route = createScheduleRoute({
    identityMasterKey: master,
    computers,
    json: (response, status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    },
  });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://gateway.invalid");
    if (!(await route(request, response, url))) {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = (
    schedule: unknown,
    options: { key?: Buffer; as?: string; person?: boolean; body?: string; method?: string } = {},
  ) => {
    const body = JSON.stringify(schedule);
    const target = `/gateway/internal/schedule?sha256=${bodyDigest(body)}`;
    const header = signIdentity({
      key: options.key ?? deriveComputerKey(master, computer),
      method: options.method ?? "POST",
      target,
      person: options.person ? { sub: "1001", email: "ada@northwind.example.com", name: "Ada" } : null,
      computer: options.as ?? computer,
    });
    return fetch(`${base}${target}`, {
      method: options.method ?? "POST",
      headers: { [computerHeader]: options.as ?? computer, ...identityHeaders(header) },
      body: options.method === "GET" ? undefined : (options.body ?? body),
    });
  };
  return { computers, send, base };
}

describe("schedule reports from a computer", () => {
  it("records a schedule signed by the computer itself", async () => {
    const { computers, send } = await setup();
    const response = await send({ nextRunAt: "2026-11-25T13:00:00.000Z", busy: true });
    expect(response.status).toBe(202);
    expect(computers.reports).toEqual([
      { name: computer, schedule: { nextRunAt: "2026-11-25T13:00:00.000Z", busy: true } },
    ]);
  });

  it("refuses a report that is unsigned, tampered, from a person or for another computer", async () => {
    const { computers, send, base } = await setup();
    const schedule = { nextRunAt: null, busy: false };
    expect((await fetch(`${base}/gateway/internal/schedule`, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await send(schedule, { key: randomBytes(32) })).status).toBe(401);
    expect((await send(schedule, { person: true })).status).toBe(401);
    expect((await send(schedule, { as: "moss-ffffffffffffffffffff" })).status).toBe(401);
    expect((await send(schedule, { body: JSON.stringify({ nextRunAt: null, busy: true }) })).status).toBe(400);
    expect((await send({ nextRunAt: "tomorrow", busy: false })).status).toBe(400);
    expect((await send(schedule, { method: "GET" })).status).toBe(405);
    expect(computers.reports).toEqual([]);
  });
});
