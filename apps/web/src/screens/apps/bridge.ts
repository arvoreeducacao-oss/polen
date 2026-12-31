import { z } from "zod";
import {
  AppBridgeCall,
  ArtifactStorageCall,
  appBridgeCallType,
  appBridgeResultType,
  hostCanGive,
  type AppBridgeError,
  type AppBridgeResult,
  type AppConnectorCallBody,
  type AppConnectorCallResult,
  type AppConnectorTarget,
  type AppHostSupport,
  type ArtifactDataValue,
  type AppGrantState,
  type AppPermission,
  type Approval,
  type InstalledApp,
} from "@polen/shared";
import { ApiError } from "../../lib/api.ts";

type Parsed<C> = { id: string; call: C } | { id: string; error: AppBridgeError };
export type ParsedBridgeCall = Parsed<AppBridgeCall>;
export type ParsedStorageCall = Parsed<ArtifactStorageCall>;

const BridgeEnvelope = z.object({ type: z.literal(appBridgeCallType), id: z.string().min(1).max(64) });

function parseWith<C>(schema: z.ZodType<C>, data: unknown): Parsed<C> | null {
  const envelope = BridgeEnvelope.safeParse(data);
  if (!envelope.success) return null;
  const call = schema.safeParse(data);
  return call.success ? { id: envelope.data.id, call: call.data } : { id: envelope.data.id, error: "invalid_call" };
}

export function parseBridgeCall(data: unknown): ParsedBridgeCall | null {
  return parseWith(AppBridgeCall, data);
}

export function parseStorageCall(data: unknown): ParsedStorageCall | null {
  return parseWith(ArtifactStorageCall, data);
}

export type GrantState = AppGrantState | "pending" | "not_declared" | "unavailable";

export function grantState(app: InstalledApp, permission: AppPermission, host: AppHostSupport | null): GrantState {
  if (!app.asks.includes(permission)) return "not_declared";
  if (!hostCanGive(host, permission)) return "unavailable";
  if (app.pending.includes(permission)) return "pending";
  const grant = app.grants.find((item) => item.permission === permission);
  return grant ? grant.state : "pending";
}

export function permissionsToAsk(app: InstalledApp, host: AppHostSupport | null): AppPermission[] {
  return app.pending.filter((permission) => grantState(app, permission, host) === "pending");
}

export type SharedStorage = {
  read: (key: string) => Promise<ArtifactDataValue | null>;
  write: (key: string, value: ArtifactDataValue) => Promise<void>;
  remove: (key: string) => Promise<void>;
  list: (prefix: string) => Promise<string[]>;
};

export type BridgeHost = {
  app: () => InstalledApp;
  host: () => AppHostSupport | null;
  askPermission: (permission: AppPermission) => Promise<AppGrantState>;
  notify: (body: { title: string; body: string }) => Promise<void>;
  setMenuBar: (title: string | null) => Promise<void>;
  setShortcut: (accelerator: string | null) => Promise<InstalledApp>;
  setAlwaysOnTop: (on: boolean) => Promise<void>;
  readData: (key: string) => Promise<ArtifactDataValue>;
  writeData: (key: string, value: ArtifactDataValue) => Promise<void>;
  removeData: (key: string) => Promise<void>;
  shared: SharedStorage;
  callConnector: (body: AppConnectorCallBody) => Promise<AppConnectorCallResult>;
  settleApproval: (approval: Approval, connector: AppConnectorTarget) => Promise<"allow" | "deny">;
  withdrawApproval: (approvalId: string) => Promise<boolean>;
};

export type StorageHost = Pick<BridgeHost, "readData" | "writeData" | "removeData" | "shared">;

type Outcome = { value: unknown } | AppBridgeError;

async function ensureGranted(host: BridgeHost, permission: AppPermission): Promise<AppBridgeError | null> {
  const state = grantState(host.app(), permission, host.host());
  if (state === "allowed") return null;
  if (state === "not_declared") return "not_declared";
  if (state !== "pending") return "not_allowed";
  return (await host.askPermission(permission)) === "allowed" ? null : "not_allowed";
}

function failureFor(error: unknown): AppBridgeError {
  if (!(error instanceof ApiError)) return "failed";
  if (error.status === 403 || error.code === "unavailable") return "not_allowed";
  if (error.status === 404 && error.code === "not_found") return "not_found";
  if (error.status === 413) return "too_large";
  if (error.code === "not_declared") return "not_declared";
  return "failed";
}

async function readOrNull(host: StorageHost, key: string): Promise<ArtifactDataValue | null> {
  try {
    return await host.readData(key);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

const sharedUnavailableCodes = new Set(["not_in_drive", "not_connected", "signed_out", "device_revoked", "not_found"]);

async function shared(work: () => Promise<unknown>): Promise<Outcome> {
  try {
    const value = await work();
    return { value: value === undefined ? null : value };
  } catch (error) {
    if (error instanceof ApiError && sharedUnavailableCodes.has(error.code)) return "shared_unavailable";
    throw error;
  }
}

async function runStorage(host: StorageHost, call: ArtifactStorageCall): Promise<Outcome> {
  switch (call.method) {
    case "storage.get":
      return { value: await readOrNull(host, call.args.key) };
    case "storage.set":
      await host.writeData(call.args.key, call.args.value);
      return { value: null };
    case "storage.remove":
      await host.removeData(call.args.key);
      return { value: null };
    case "storage.shared.get":
      return shared(() => host.shared.read(call.args.key));
    case "storage.shared.set":
      return shared(() => host.shared.write(call.args.key, call.args.value));
    case "storage.shared.remove":
      return shared(() => host.shared.remove(call.args.key));
    case "storage.shared.list":
      return shared(() => host.shared.list(call.args.prefix));
  }
}

async function callConnector(host: BridgeHost, body: AppConnectorCallBody): Promise<Outcome> {
  const declared = host.app().connectors.some((use) => use.connectorId === body.connectorId && use.tool === body.tool);
  if (!declared) return "not_declared";
  const first = await host.callConnector(body);
  if (first.status === "ok") return { value: first.result };
  if (first.status === "denied") return "denied";
  const decision = await host.settleApproval(first.approval, first.connector).catch(async (error: unknown) => {
    await host.withdrawApproval(first.approval.id).catch(() => false);
    throw error;
  });
  if (decision === "deny") return "denied";
  const retry = await host.callConnector({ ...body, approvalId: first.approval.id });
  return retry.status === "ok" ? { value: retry.result } : "denied";
}

async function run(host: BridgeHost, call: AppBridgeCall): Promise<Outcome> {
  const app = host.app();
  const computer = host.host();
  const needs = (permission: AppPermission) => ensureGranted(host, permission);
  switch (call.method) {
    case "permissions.request": {
      const state = grantState(app, call.args.permission, computer);
      if (state === "not_declared") return "not_declared";
      if (state === "unavailable") return { value: "denied" };
      if (state === "pending") return { value: await host.askPermission(call.args.permission) };
      return { value: state };
    }
    case "notify": {
      const refused = await needs("notifications");
      if (refused) return refused;
      await host.notify(call.args);
      return { value: null };
    }
    case "menuBar.set": {
      const refused = await needs("menu_bar");
      if (refused) return refused;
      await host.setMenuBar(call.args.title);
      return { value: null };
    }
    case "shortcut.set": {
      if (call.args.accelerator !== null) {
        const refused = await needs("global_shortcut");
        if (refused) return refused;
      }
      return { value: (await host.setShortcut(call.args.accelerator)).shortcut };
    }
    case "window.alwaysOnTop": {
      if (call.args.on) {
        const refused = await needs("always_on_top");
        if (refused) return refused;
      }
      await host.setAlwaysOnTop(call.args.on);
      return { value: null };
    }
    case "storage.get":
    case "storage.set":
    case "storage.remove":
    case "storage.shared.get":
    case "storage.shared.set":
    case "storage.shared.remove":
    case "storage.shared.list":
      return runStorage(host, call);
    case "connectors.call":
      return callConnector(host, call.args);
  }
}

async function settle<C>(parsed: Parsed<C>, perform: (call: C) => Promise<Outcome>): Promise<AppBridgeResult> {
  if ("error" in parsed) return { type: appBridgeResultType, id: parsed.id, ok: false, error: parsed.error };
  let outcome: Outcome;
  try {
    outcome = await perform(parsed.call);
  } catch (error) {
    outcome = failureFor(error);
  }
  return typeof outcome === "string"
    ? { type: appBridgeResultType, id: parsed.id, ok: false, error: outcome }
    : { type: appBridgeResultType, id: parsed.id, ok: true, ...outcome };
}

export function answerBridgeCall(host: BridgeHost, parsed: ParsedBridgeCall): Promise<AppBridgeResult> {
  return settle(parsed, (call) => run(host, call));
}

export function answerStorageCall(host: StorageHost, parsed: ParsedStorageCall): Promise<AppBridgeResult> {
  return settle(parsed, (call) => runStorage(host, call));
}
