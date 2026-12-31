import { describe, expect, it, vi } from "vitest";
import type { AppConnectorCallResult, AppHostSupport, Approval, InstalledApp } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import {
  answerBridgeCall,
  grantState,
  parseBridgeCall,
  permissionsToAsk,
  type BridgeHost,
  type SharedStorage,
} from "./bridge.ts";
const noTray: AppHostSupport = { menuBar: "unavailable", globalShortcut: "available", alwaysOnTop: "unknown" };

const app: InstalledApp = {
  id: "app_queue",
  artifactId: "art_queue",
  name: "Support queue",
  icon: { glyph: "list-checks", color: "#2E6B47" },
  version: 4,
  grants: [
    { permission: "notifications", version: 4, state: "allowed", decidedAt: "2026-11-29T10:00:00Z" },
    { permission: "menu_bar", version: 4, state: "denied", decidedAt: "2026-11-29T10:00:00Z" },
  ],
  asks: ["notifications", "menu_bar", "global_shortcut", "always_on_top"],
  pending: ["global_shortcut", "always_on_top"],
  connectors: [
    { connectorId: "helpdesk", tool: "list_tickets" },
    { connectorId: "helpdesk", tool: "assign_ticket" },
  ],
  shortcut: null,
  createdAt: "2026-11-28T10:00:00Z",
  updatedAt: "2026-11-29T10:00:00Z",
};

const approval: Approval = {
  id: "apr_1",
  conversationId: "app:app_queue",
  messageId: null,
  kind: "tool",
  title: "Assign a ticket",
  detail: "Make Ada Lovelace the owner of NW-118",
  source: "Support queue",
  status: "pending",
  decision: null,
  sessionAllowed: false,
  createdAt: "2026-11-29T14:30:00Z",
};

const target = { connectorId: "con_1", connectorName: "Helpdesk", tool: "assign_ticket", label: "Assign a ticket" };
const needsApproval: AppConnectorCallResult = { status: "needs_approval", approval, connector: target };
const assigned: AppConnectorCallResult = { status: "ok", result: { output: "assigned", isError: false } };

function sharedStorage(overrides: Partial<SharedStorage> = {}): SharedStorage {
  return {
    read: vi.fn(async () => ({ status: "open" })),
    write: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    list: vi.fn(async () => ["ticket:1042", "ticket:1043"]),
    ...overrides,
  };
}

function host(
  overrides: Partial<BridgeHost> = {},
  current: InstalledApp = app,
  computer: AppHostSupport | null = null,
): BridgeHost {
  return {
    app: () => current,
    host: () => computer,
    askPermission: vi.fn(async () => "allowed" as const),
    notify: vi.fn(async () => undefined),
    setMenuBar: vi.fn(async () => undefined),
    setShortcut: vi.fn(async (accelerator: string | null) => ({ ...current, shortcut: accelerator })),
    setAlwaysOnTop: vi.fn(async () => undefined),
    readData: vi.fn(async () => ({ seen: 3 })),
    writeData: vi.fn(async () => undefined),
    removeData: vi.fn(async () => undefined),
    shared: sharedStorage(),
    callConnector: vi.fn(async () => ({ status: "ok" as const, result: { output: "[]", isError: false } })),
    settleApproval: vi.fn(async () => "allow" as const),
    withdrawApproval: vi.fn(async () => true),
    ...overrides,
  };
}

async function ask(bridge: BridgeHost, method: string, args: unknown) {
  const parsed = parseBridgeCall({ type: "polen:app-call", id: "c1", method, args });
  if (!parsed) throw new Error("call was ignored");
  return answerBridgeCall(bridge, parsed);
}

describe("parseBridgeCall", () => {
  it("ignores messages that are not bridge calls", () => {
    expect(parseBridgeCall({ type: "polen:artifact-error", message: "x" })).toBeNull();
    expect(parseBridgeCall("hello")).toBeNull();
    expect(parseBridgeCall({ type: "polen:app-call", method: "notify" })).toBeNull();
  });

  it("answers an unknown method and bad args with invalid_call instead of running them", async () => {
    expect(await ask(host(), "fs.write", {})).toEqual({
      type: "polen:app-result",
      id: "c1",
      ok: false,
      error: "invalid_call",
    });
    expect(await ask(host(), "notify", { title: "" })).toMatchObject({ ok: false, error: "invalid_call" });
  });
});

describe("grantState", () => {
  it("reads each permission as allowed, denied, pending or not declared", () => {
    expect(grantState(app, "notifications", null)).toBe("allowed");
    expect(grantState(app, "menu_bar", null)).toBe("denied");
    expect(grantState(app, "global_shortcut", null)).toBe("pending");
    expect(grantState({ ...app, asks: ["notifications"] }, "menu_bar", null)).toBe("not_declared");
  });

  it("leaves out what this computer cannot do, and asks normally when it is unknown", () => {
    const fresh = { ...app, grants: [], pending: app.asks };
    expect(grantState(fresh, "menu_bar", noTray)).toBe("unavailable");
    expect(permissionsToAsk(fresh, noTray)).toEqual(["notifications", "global_shortcut", "always_on_top"]);
    expect(permissionsToAsk(fresh, null)).toEqual(app.asks);
  });
});

describe("permissions.request", () => {
  it("asks the person only when this version has no decision yet", async () => {
    const bridge = host();
    expect(await ask(bridge, "permissions.request", { permission: "global_shortcut" })).toMatchObject({
      ok: true,
      value: "allowed",
    });
    expect(bridge.askPermission).toHaveBeenCalledWith("global_shortcut");
  });

  it("answers from the stored decision without asking again", async () => {
    const bridge = host();
    expect(await ask(bridge, "permissions.request", { permission: "menu_bar" })).toMatchObject({ value: "denied" });
    expect(bridge.askPermission).not.toHaveBeenCalled();
  });

  it("answers denied without asking for something this computer cannot do", async () => {
    const bridge = host({}, { ...app, grants: [], pending: app.asks }, noTray);
    expect(await ask(bridge, "permissions.request", { permission: "menu_bar" })).toMatchObject({ value: "denied" });
    expect(await ask(bridge, "menuBar.set", { title: "3" })).toMatchObject({ error: "not_allowed" });
    expect(bridge.askPermission).not.toHaveBeenCalled();
  });

  it("refuses a permission the code does not use", async () => {
    const bridge = host({}, { ...app, asks: ["notifications"] });
    expect(await ask(bridge, "permissions.request", { permission: "menu_bar" })).toMatchObject({
      error: "not_declared",
    });
  });
});

describe("window powers", () => {
  it("notifies with the grant and answers null", async () => {
    const bridge = host();
    expect(await ask(bridge, "notify", { title: "Support queue", body: "NW-118" })).toMatchObject({
      ok: true,
      value: null,
    });
    expect(bridge.notify).toHaveBeenCalledWith({ title: "Support queue", body: "NW-118" });
  });

  it("asks first when the permission is still pending, and calls the route only once allowed", async () => {
    const undecided = { ...app, grants: [], pending: app.asks };
    const allowing = host({}, undecided);
    expect(await ask(allowing, "notify", { title: "Support queue" })).toMatchObject({ ok: true });
    expect(allowing.askPermission).toHaveBeenCalledWith("notifications");
    expect(allowing.notify).toHaveBeenCalled();
    const refusing = host({ askPermission: vi.fn(async () => "denied" as const) }, undecided);
    expect(await ask(refusing, "notify", { title: "Support queue" })).toMatchObject({ error: "not_allowed" });
    expect(refusing.notify).not.toHaveBeenCalled();
  });

  it("does not set the menu bar after the person said no", async () => {
    const bridge = host();
    expect(await ask(bridge, "menuBar.set", { title: "3" })).toMatchObject({ error: "not_allowed" });
    expect(bridge.setMenuBar).not.toHaveBeenCalled();
  });

  it("lets the app clear its shortcut and turn always-on-top off without a grant", async () => {
    const bridge = host({ askPermission: vi.fn(async () => "denied" as const) });
    expect(await ask(bridge, "shortcut.set", { accelerator: "CommandOrControl+Alt+P" })).toMatchObject({
      error: "not_allowed",
    });
    expect(await ask(bridge, "shortcut.set", { accelerator: null })).toMatchObject({ ok: true, value: null });
    expect(await ask(bridge, "window.alwaysOnTop", { on: true })).toMatchObject({ error: "not_allowed" });
    expect(await ask(bridge, "window.alwaysOnTop", { on: false })).toMatchObject({ ok: true });
  });

  it("maps the engine's refusals to bridge errors", async () => {
    const forbidden = host({ notify: vi.fn(async () => Promise.reject(new ApiError(403, "not_allowed"))) });
    expect(await ask(forbidden, "notify", { title: "Support queue" })).toMatchObject({ error: "not_allowed" });
    const trayAllowed = {
      ...app,
      grants: [{ permission: "menu_bar" as const, version: 4, state: "allowed" as const, decidedAt: app.createdAt }],
    };
    const gone = host({ setMenuBar: vi.fn(async () => Promise.reject(new ApiError(400, "unavailable"))) }, trayAllowed);
    expect(await ask(gone, "menuBar.set", { title: "3" })).toMatchObject({ error: "not_allowed" });
    expect(gone.setMenuBar).toHaveBeenCalled();
    const full = host({ writeData: vi.fn(async () => Promise.reject(new ApiError(413, "storage_full"))) });
    expect(await ask(full, "storage.set", { key: "rows", value: [1] })).toMatchObject({ error: "too_large" });
  });
});

describe("storage", () => {
  it("reads and writes the app's own data without asking", async () => {
    const bridge = host();
    expect(await ask(bridge, "storage.get", { key: "seen" })).toMatchObject({ value: { seen: 3 } });
    expect(await ask(bridge, "storage.set", { key: "seen", value: 4 })).toMatchObject({ ok: true });
    expect(bridge.writeData).toHaveBeenCalledWith("seen", 4);
  });

  it("answers null for a key that does not exist", async () => {
    const bridge = host({ readData: vi.fn(async () => Promise.reject(new ApiError(404, "not_found"))) });
    expect(await ask(bridge, "storage.get", { key: "missing" })).toEqual({
      type: "polen:app-result",
      id: "c1",
      ok: true,
      value: null,
    });
  });
});

describe("storage.shared", () => {
  it("reads, writes, removes and lists the data everyone who opens the artifact shares", async () => {
    const shared = sharedStorage();
    const bridge = host({ shared });
    expect(await ask(bridge, "storage.shared.get", { key: "ticket:1042" })).toMatchObject({
      ok: true,
      value: { status: "open" },
    });
    expect(await ask(bridge, "storage.shared.set", { key: "ticket:1042", value: { status: "done" } })).toEqual({
      type: "polen:app-result",
      id: "c1",
      ok: true,
      value: null,
    });
    expect(shared.write).toHaveBeenCalledWith("ticket:1042", { status: "done" });
    expect(await ask(bridge, "storage.shared.remove", { key: "ticket:1043" })).toMatchObject({ ok: true, value: null });
    expect(shared.remove).toHaveBeenCalledWith("ticket:1043");
    expect(await ask(bridge, "storage.shared.list", { prefix: "ticket:" })).toMatchObject({
      ok: true,
      value: ["ticket:1042", "ticket:1043"],
    });
    expect(shared.list).toHaveBeenCalledWith("ticket:");
    expect(await ask(bridge, "storage.shared.list", {})).toMatchObject({ ok: true });
    expect(shared.list).toHaveBeenLastCalledWith("");
    expect(bridge.readData).not.toHaveBeenCalled();
    expect(bridge.writeData).not.toHaveBeenCalled();
  });

  it("answers shared_unavailable when the artifact is not in the company Drive or cannot reach it", async () => {
    for (const refusal of [
      new ApiError(409, "not_in_drive"),
      new ApiError(409, "not_connected"),
      new ApiError(403, "signed_out"),
      new ApiError(403, "device_revoked"),
      new ApiError(404, "not_found"),
    ]) {
      const bridge = host({ shared: sharedStorage({ read: vi.fn(async () => Promise.reject(refusal)) }) });
      expect(await ask(bridge, "storage.shared.get", { key: "ticket:1042" })).toEqual({
        type: "polen:app-result",
        id: "c1",
        ok: false,
        error: "shared_unavailable",
      });
    }
    const full = host({
      shared: sharedStorage({ write: vi.fn(async () => Promise.reject(new ApiError(413, "storage_full"))) }),
    });
    expect(await ask(full, "storage.shared.set", { key: "ticket:1", value: 1 })).toMatchObject({ error: "too_large" });
    const down = host({
      shared: sharedStorage({ list: vi.fn(async () => Promise.reject(new ApiError(503, "unreachable"))) }),
    });
    expect(await ask(down, "storage.shared.list", { prefix: "" })).toMatchObject({ error: "failed" });
  });

  it("refuses bad shared keys and prefixes without calling the host", async () => {
    const shared = sharedStorage();
    const bridge = host({ shared });
    for (const [method, args] of [
      ["storage.shared.get", { key: ".." }],
      ["storage.shared.set", { key: "bad key", value: 1 }],
      ["storage.shared.remove", { key: "k".repeat(129) }],
      ["storage.shared.list", { prefix: "a b" }],
    ] as const) {
      expect(await ask(bridge, method, args)).toMatchObject({ ok: false, error: "invalid_call" });
    }
    expect(shared.read).not.toHaveBeenCalled();
    expect(shared.write).not.toHaveBeenCalled();
    expect(shared.remove).not.toHaveBeenCalled();
    expect(shared.list).not.toHaveBeenCalled();
  });
});

describe("connectors.call", () => {
  it("refuses a connector tool the code does not use", async () => {
    const bridge = host();
    expect(
      await ask(bridge, "connectors.call", { connectorId: "helpdesk", tool: "delete_ticket", input: {} }),
    ).toMatchObject({ error: "not_declared" });
    expect(bridge.callConnector).not.toHaveBeenCalled();
  });

  it("shows the approval and tries again with it once the person allows", async () => {
    const callConnector = vi
      .fn<BridgeHost["callConnector"]>()
      .mockResolvedValueOnce(needsApproval)
      .mockResolvedValueOnce(assigned);
    const bridge = host({ callConnector });
    const result = await ask(bridge, "connectors.call", {
      connectorId: "helpdesk",
      tool: "assign_ticket",
      input: { ticket: "NW-118" },
    });
    expect(result).toMatchObject({ ok: true, value: { output: "assigned", isError: false } });
    expect(bridge.settleApproval).toHaveBeenCalledWith(approval, target);
    expect(callConnector).toHaveBeenLastCalledWith({
      connectorId: "helpdesk",
      tool: "assign_ticket",
      input: { ticket: "NW-118" },
      approvalId: "apr_1",
    });
  });

  it("stops when the person refuses", async () => {
    const callConnector = vi.fn<BridgeHost["callConnector"]>().mockResolvedValue(needsApproval);
    const bridge = host({ callConnector, settleApproval: vi.fn(async () => "deny" as const) });
    expect(
      await ask(bridge, "connectors.call", { connectorId: "helpdesk", tool: "assign_ticket", input: {} }),
    ).toMatchObject({ ok: false, error: "denied" });
    expect(callConnector).toHaveBeenCalledTimes(1);
  });

  it("withdraws the engine's request when the window has no room for another approval", async () => {
    const callConnector = vi.fn<BridgeHost["callConnector"]>().mockResolvedValue(needsApproval);
    const bridge = host({
      callConnector,
      settleApproval: vi.fn(async () => Promise.reject(new Error("too_many_approvals"))),
    });
    expect(
      await ask(bridge, "connectors.call", { connectorId: "helpdesk", tool: "assign_ticket", input: {} }),
    ).toMatchObject({ ok: false, error: "failed" });
    expect(bridge.withdrawApproval).toHaveBeenCalledWith("apr_1");
    expect(callConnector).toHaveBeenCalledTimes(1);
  });

  it("answers failed even when withdrawing the request fails too", async () => {
    const bridge = host({
      callConnector: vi.fn<BridgeHost["callConnector"]>().mockResolvedValue(needsApproval),
      settleApproval: vi.fn(async () => Promise.reject(new Error("too_many_approvals"))),
      withdrawApproval: vi.fn(async () => Promise.reject(new Error("offline"))),
    });
    expect(
      await ask(bridge, "connectors.call", { connectorId: "helpdesk", tool: "assign_ticket", input: {} }),
    ).toMatchObject({ ok: false, error: "failed" });
  });

  it("passes any engine denial on as denied", async () => {
    const bridge = host({
      callConnector: vi.fn(async () => ({ status: "denied" as const, reason: "signed_out" as const })),
    });
    expect(
      await ask(bridge, "connectors.call", { connectorId: "helpdesk", tool: "list_tickets", input: {} }),
    ).toMatchObject({ error: "denied" });
  });

  it("reports a failed request as failed", async () => {
    const bridge = host({ callConnector: vi.fn(async () => Promise.reject(new Error("offline"))) });
    expect(
      await ask(bridge, "connectors.call", { connectorId: "helpdesk", tool: "list_tickets", input: {} }),
    ).toMatchObject({ ok: false, error: "failed" });
  });
});
