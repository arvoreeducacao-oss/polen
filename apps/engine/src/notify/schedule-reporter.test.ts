import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { IdentityVerifier, signIdentity } from "@polen/identity";
import type { ComputerSchedule } from "@polen/shared";
import { testIdentity } from "../auth/test-identity.ts";
import { ScheduleReporter } from "./schedule-reporter.ts";

function setup(options: { status?: number } = {}) {
  const identity = testIdentity("https://polen.example.com");
  const computer = identity.server.computer;
  const verifier = new IdentityVerifier({ key: identity.key, computer });
  let clock = Date.parse("2026-11-25T12:00:00Z");
  let state: ComputerSchedule = { nextRunAt: "2026-11-25T13:00:00.000Z", busy: false };
  let status = options.status ?? 202;
  const received: { computer: string; body: ComputerSchedule }[] = [];
  const reporter = new ScheduleReporter({
    gatewayUrl: "http://gateway.example.com",
    sign: (method, target) => ({
      computer,
      header: signIdentity({ key: identity.key, method, target, person: null, computer }),
    }),
    state: async () => state,
    now: () => clock,
    send: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url).slice("http://gateway.example.com".length);
      const headers = init?.headers as Record<string, string>;
      const body = String(init?.body);
      const verified = verifier.verify({ method: "POST", target, header: headers["x-moss-identity"] });
      const digest = new URL(target, "http://gateway.invalid").searchParams.get("sha256");
      expect(verified.ok && verified.claims.person === null).toBe(true);
      expect(new URL(target, "http://gateway.invalid").pathname).toBe("/gateway/internal/schedule");
      expect(digest).toBe(createHash("sha256").update(body).digest("hex"));
      received.push({ computer: headers["x-moss-computer"] ?? "", body: JSON.parse(body) as ComputerSchedule });
      return new Response("{}", { status });
    }) as typeof fetch,
  });
  return {
    reporter,
    received,
    computer,
    setState: (next: ComputerSchedule) => {
      state = next;
    },
    setStatus: (next: number) => {
      status = next;
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("schedule reports to the gateway", () => {
  it("send the next run signed by the computer, and again only when it changes, when busy or after a while", async () => {
    const { reporter, received, computer, setState, advance } = setup();
    await reporter.report();
    expect(received).toEqual([{ computer, body: { nextRunAt: "2026-11-25T13:00:00.000Z", busy: false } }]);
    await reporter.report();
    expect(received).toHaveLength(1);
    setState({ nextRunAt: "2026-11-25T13:00:00.000Z", busy: true });
    await reporter.report();
    await reporter.report();
    expect(received).toHaveLength(3);
    setState({ nextRunAt: null, busy: false });
    await reporter.report();
    expect(received.at(-1)?.body).toEqual({ nextRunAt: null, busy: false });
    await reporter.report();
    expect(received).toHaveLength(4);
    advance(11 * 60_000);
    await reporter.report();
    expect(received).toHaveLength(5);
  });

  it("try again when the gateway did not take the report", async () => {
    const { reporter, received, setStatus } = setup({ status: 503 });
    await reporter.report();
    setStatus(202);
    await reporter.report();
    await reporter.report();
    expect(received).toHaveLength(2);
  });
});
