import { describe, expect, it } from "vitest";
import { ServerEventParser } from "./server-events.ts";

describe("reading the events the company server streams", () => {
  it("splits named and unnamed events and skips comments", () => {
    const parser = new ServerEventParser();
    const events = parser.push(
      'event: ready\ndata: {}\n\n: keep alive\n\ndata: {"type":"apps.changed"}\n\nevent: ping\ndata: {}\n\n',
    );
    expect(events).toEqual([
      { event: "ready", data: "{}" },
      { event: "message", data: '{"type":"apps.changed"}' },
      { event: "ping", data: "{}" },
    ]);
  });

  it("waits for the rest of an event that arrives in pieces, even between CR and LF", () => {
    const parser = new ServerEventParser();
    expect(parser.push('data: {"type":')).toEqual([]);
    expect(parser.push('"app.open","appId":"app_queue"}\r')).toEqual([]);
    expect(parser.push("\n\r")).toEqual([]);
    expect(parser.push("\n")).toEqual([{ event: "message", data: '{"type":"app.open","appId":"app_queue"}' }]);
  });

  it("joins data lines and ignores fields it does not use", () => {
    const parser = new ServerEventParser();
    expect(parser.push("id: 7\nretry: 1000\ndata:first\ndata: second\n\nevent: lonely\n\n")).toEqual([
      { event: "message", data: "first\nsecond" },
    ]);
  });

  it("gives up on an event that never ends", () => {
    const parser = new ServerEventParser();
    expect(() => parser.push(`data: ${"x".repeat(1024 * 1024)}`)).toThrow();
  });
});
