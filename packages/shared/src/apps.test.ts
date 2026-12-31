import { describe, expect, it } from "vitest";
import {
  AppBridgeCall,
  AppConnectorCallBody,
  AppIcon,
  ArtifactStorageCall,
  appBridgeMethods,
  appBridgeValues,
  artifactStorageMethods,
  declaredAsks,
  isAppAccelerator,
  isInstallableArtifactKind,
} from "./apps.ts";

describe("declaredAsks", () => {
  it("find each permission the code uses and nothing else", () => {
    const code = `
      export default function Queue() {
        window.polen.notify({ title: "New request" });
        polen.menuBar.set({ title: "3" });
        return null;
      }`;
    expect(declaredAsks(code).asks).toEqual(["notifications", "menu_bar"]);
    expect(declaredAsks("polen.shortcut.set({ accelerator: 'Alt+K' })").asks).toEqual(["global_shortcut"]);
    expect(declaredAsks("polen?.window?.alwaysOnTop({ on: true })").asks).toEqual(["always_on_top"]);
    expect(declaredAsks("const polenNotify = 1; apolen.notify()").asks).toEqual([]);
  });

  it("list connector tools called with literal names, once each", () => {
    const code = `
      await polen.connectors.call("requests", "list_requests", {});
      await polen.connectors.call('requests', 'assign_request', { id });
      await polen.connectors.call("requests", "list_requests", { page: 2 });
      await polen.connectors.call(connectorName, "delete_everything");`;
    expect(declaredAsks(code).connectors).toEqual([
      { connectorId: "requests", tool: "list_requests" },
      { connectorId: "requests", tool: "assign_request" },
    ]);
  });
});

describe("app contract", () => {
  it("install only html and react artifacts", () => {
    expect(isInstallableArtifactKind("html")).toBe(true);
    expect(isInstallableArtifactKind("react")).toBe(true);
    expect(isInstallableArtifactKind("markdown")).toBe(false);
    expect(isInstallableArtifactKind("document")).toBe(false);
  });

  it("accept a glyph name and a hex color as the icon", () => {
    expect(AppIcon.safeParse({ glyph: "list-checks", color: "#2E6B47" }).success).toBe(true);
    expect(AppIcon.safeParse({ glyph: "<svg>", color: "#2E6B47" }).success).toBe(false);
    expect(AppIcon.safeParse({ glyph: "skull", color: "#2E6B47" }).success).toBe(false);
    expect(AppIcon.safeParse({ glyph: "list-checks", color: "red" }).success).toBe(false);
  });

  it("accept global shortcuts with a modifier other than shift", () => {
    expect(isAppAccelerator("CommandOrControl+Shift+K")).toBe(true);
    expect(isAppAccelerator("Alt+F5")).toBe(true);
    expect(isAppAccelerator("Shift+K")).toBe(false);
    expect(isAppAccelerator("K")).toBe(false);
    expect(isAppAccelerator("Alt+Alt+K")).toBe(false);
    expect(isAppAccelerator("Hyper+K")).toBe(false);
  });

  it("parse bridge calls by method and refuse malformed ones", () => {
    expect(appBridgeMethods).toEqual([
      "permissions.request",
      "notify",
      "menuBar.set",
      "shortcut.set",
      "window.alwaysOnTop",
      "storage.get",
      "storage.set",
      "storage.remove",
      "storage.shared.get",
      "storage.shared.set",
      "storage.shared.remove",
      "storage.shared.list",
      "connectors.call",
    ]);
    const call = AppBridgeCall.safeParse({
      type: "polen:app-call",
      id: "1",
      method: "storage.set",
      args: { key: "filters", value: { owner: "me" } },
    });
    expect(call.success).toBe(true);
    const wrongArgs = AppBridgeCall.safeParse({
      type: "polen:app-call",
      id: "2",
      method: "permissions.request",
      args: { permission: "full_access" },
    });
    expect(wrongArgs.success).toBe(false);
    const unknownMethod = AppBridgeCall.safeParse({ type: "polen:app-call", id: "3", method: "shell.run", args: {} });
    expect(unknownMethod.success).toBe(false);
    const noApprovalFromTheApp = AppBridgeCall.safeParse({
      type: "polen:app-call",
      id: "4",
      method: "connectors.call",
      args: { connectorId: "requests", tool: "assign_request", input: {}, approvalId: "apr_1" },
    });
    expect(noApprovalFromTheApp.success && "approvalId" in noApprovalFromTheApp.data.args).toBe(false);
    expect(Object.keys(appBridgeValues)).toEqual(appBridgeMethods);
    expect(artifactStorageMethods).toEqual([
      "storage.get",
      "storage.set",
      "storage.remove",
      "storage.shared.get",
      "storage.shared.set",
      "storage.shared.remove",
      "storage.shared.list",
    ]);
    const shared = (method: string, args: unknown) =>
      ArtifactStorageCall.safeParse({ type: "polen:app-call", id: "7", method, args });
    expect(shared("storage.shared.set", { key: "ticket:1042", value: { status: "open" } }).success).toBe(true);
    expect(shared("storage.shared.get", { key: ".." }).success).toBe(false);
    expect(shared("storage.shared.list", {}).data).toMatchObject({ args: { prefix: "" } });
    expect(shared("storage.shared.list", { prefix: "a b" }).success).toBe(false);
    expect(
      ArtifactStorageCall.safeParse({ type: "polen:app-call", id: "5", method: "storage.get", args: { key: "items" } })
        .success,
    ).toBe(true);
    expect(
      ArtifactStorageCall.safeParse({ type: "polen:app-call", id: "6", method: "notify", args: { title: "Hi" } })
        .success,
    ).toBe(false);
    expect(appBridgeValues["storage.get"].safeParse(null).success).toBe(true);
    expect(appBridgeValues["connectors.call"].safeParse({ output: "[]", isError: false }).success).toBe(true);
    expect(AppConnectorCallBody.safeParse({ connectorId: "requests", tool: "x", approvalId: "apr_1" }).success).toBe(
      true,
    );
  });
});
