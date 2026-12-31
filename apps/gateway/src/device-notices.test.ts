import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader } from "@polen/identity/device";
import { ServiceNotification, notificationsPath } from "@polen/shared";
import { isNewDevice, orgComputerNotifier, orgDeviceNotifier } from "./device-notices.ts";
import type { PushMessage } from "./push/sender.ts";
import type { WebSession } from "./sessions.ts";

const session = (id: string, agent: string, mobile = false): WebSession => ({
  id: `ses_${id.padEnd(24, "0")}`,
  createdAt: "2026-11-26T12:00:00.000Z",
  lastSeenAt: "2026-11-26T12:00:00.000Z",
  agent,
  os: mobile ? "iOS" : "macOS",
  mobile,
});

describe("a new device", () => {
  it("is a browser the person never signed in with, after their first one", () => {
    const mac = session("a", "Mac · Safari");
    expect(isNewDevice([], mac)).toBe(false);
    expect(isNewDevice([mac], session("b", "Mac · Safari"))).toBe(false);
    expect(isNewDevice([mac], session("c", "iPhone · Safari", true))).toBe(true);
    expect(isNewDevice([mac], mac)).toBe(true);
  });
});

describe("the organization service notice", () => {
  it("is signed as the gateway and never fails the sign-in", async () => {
    const master = randomBytes(32);
    const posted: { url: string; header: string | null; body: string }[] = [];
    const lines: string[] = [];
    let settle: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const notify = orgDeviceNotifier({
      orgUrl: "http://moss-org.northwind.test:8091/",
      orgMasterKey: master,
      fetch: async (input, init) => {
        posted.push({
          url: String(input),
          header: new Headers(init?.headers).get(deviceHeader),
          body: String(init?.body),
        });
        settle();
        return new Response(null, { status: 202 });
      },
      log: (line) => lines.push(line),
    });
    notify({
      email: "ada@northwind.example.com",
      device: { id: "desktop:dev_0123456789abcdef", kind: "desktop", name: "Ada's laptop" },
      at: new Date("2026-11-26T12:00:00Z"),
    });
    await done;
    expect(posted[0]?.url).toBe(`http://moss-org.northwind.test:8091${notificationsPath}`);
    expect(ServiceNotification.parse(JSON.parse(posted[0]?.body ?? "{}"))).toEqual({
      kind: "device_linked",
      email: "ada@northwind.example.com",
      device: { id: "desktop:dev_0123456789abcdef", kind: "desktop", name: "Ada's laptop" },
      at: "2026-11-26T12:00:00.000Z",
    });
    const gatewayKey = deriveServiceKey(master, "gateway");
    const verifier = new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "service" && device.name === "gateway" ? gatewayKey : null),
      firstUse: async () => true,
    });
    const checked = await verifier.verify({
      method: "POST",
      target: notificationsPath,
      body: posted[0]?.body ?? "",
      header: posted[0]?.header ?? null,
    });
    expect(checked.ok).toBe(true);
    expect(deriveServiceKey(master, "gateway").equals(deriveServiceKey(master, "org"))).toBe(false);
    expect(lines).toEqual([]);
  });
});

describe("the computer notice", () => {
  it("says what happened and where, never the title or the text, and only for requests and finished tasks", async () => {
    const posted: unknown[] = [];
    const lines: string[] = [];
    const notify = orgComputerNotifier({
      orgUrl: "http://moss-org.northwind.test:8091/",
      orgMasterKey: randomBytes(32),
      fetch: async (_input, init) => {
        posted.push(ServiceNotification.parse(JSON.parse(String(init?.body))));
        throw new Error("down");
      },
      log: (line) => lines.push(line),
    });
    const task: PushMessage = {
      type: "task",
      tag: "run_northwind",
      title: "Task finished",
      body: "Weekly report",
      url: "/c/chat_1",
    };
    notify("moss-ada", { ...task, type: "approval", tag: "apr_northwind", title: "Needs your OK" });
    notify("moss-ada", { ...task, outcome: "done" });
    notify("moss-ada", { ...task, outcome: "error" });
    notify("moss-ada", { ...task, outcome: "stopped" });
    notify("moss-ada", task);
    notify("moss-ada", { ...task, type: "agent", tag: "agent_msg_1" });
    const called = { ...task, type: "agent" as const, tag: "agent_msg_2", body: "The proposal expires at 11" };
    notify("moss-ada", { ...called, callBack: "/agents/voice?say=msg_2" });
    const notice = { kind: "computer_notice", computer: "moss-ada", path: "/c/chat_1" };
    expect(posted).toEqual([
      { ...notice, event: "approval_waiting", reference: "apr_northwind" },
      { ...notice, event: "task_finished", reference: "run_northwind" },
      { ...notice, event: "task_failed", reference: "run_northwind" },
      {
        ...notice,
        event: "agent_called",
        reference: "agent_msg_2",
        about: "The proposal expires at 11",
        callBack: "/agents/voice?say=msg_2",
      },
    ]);
    await expect.poll(() => lines).toHaveLength(4);
    expect(lines[0]).toBe("polen-gateway: the organization service did not take a computer notice");
  });
});
