import { z } from "zod";
import { Approval } from "./approvals.ts";
import { SharedDataKey, SharedDataListQuery } from "./drive.ts";
import { ArtifactDataKey, ArtifactDataValue, ArtifactPreviewTheme } from "./work.ts";

export const installableArtifactKinds = ["html", "react"] as const;
export const InstallableArtifactKind = z.enum(installableArtifactKinds);
export type InstallableArtifactKind = z.infer<typeof InstallableArtifactKind>;

export function isInstallableArtifactKind(kind: string): kind is InstallableArtifactKind {
  return InstallableArtifactKind.safeParse(kind).success;
}

export const AppPermission = z.enum(["notifications", "menu_bar", "global_shortcut", "always_on_top"]);
export type AppPermission = z.infer<typeof AppPermission>;

export const appGlyphs = [
  "app-window",
  "list-checks",
  "calculator",
  "timer",
  "chart-bar",
  "calendar",
  "bell",
  "kanban",
] as const;
export const AppGlyph = z.enum(appGlyphs);
export type AppGlyph = z.infer<typeof AppGlyph>;
export const defaultAppGlyph: AppGlyph = "app-window";

export const AppIcon = z.object({
  glyph: AppGlyph,
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});
export type AppIcon = z.infer<typeof AppIcon>;

export const AppGrantState = z.enum(["allowed", "denied"]);
export type AppGrantState = z.infer<typeof AppGrantState>;

export const AppGrant = z.object({
  permission: AppPermission,
  version: z.number().int().min(1),
  state: AppGrantState,
  decidedAt: z.string(),
});
export type AppGrant = z.infer<typeof AppGrant>;

export const AppConnectorId = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);
export const AppConnectorTool = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);

export const AppConnectorUse = z.object({ connectorId: AppConnectorId, tool: AppConnectorTool });
export type AppConnectorUse = z.infer<typeof AppConnectorUse>;

const acceleratorModifiers = new Set([
  "Command",
  "Cmd",
  "Control",
  "Ctrl",
  "CommandOrControl",
  "CmdOrCtrl",
  "Alt",
  "Option",
  "AltGr",
  "Shift",
  "Super",
  "Meta",
]);
const acceleratorKey =
  /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Enter|Return|Escape|Esc|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Plus|[,./;'[\]\\`=-])$/;

export function isAppAccelerator(value: string): boolean {
  const parts = value.split("+");
  const key = parts.pop();
  if (!key || parts.length === 0 || !acceleratorKey.test(key)) return false;
  if (new Set(parts).size !== parts.length) return false;
  if (!parts.every((part) => acceleratorModifiers.has(part))) return false;
  return parts.some((part) => part !== "Shift");
}

export const AppAccelerator = z.string().min(3).max(60).refine(isAppAccelerator, "invalid_accelerator");
export type AppAccelerator = z.infer<typeof AppAccelerator>;

export const InstalledApp = z.object({
  id: z.string(),
  artifactId: z.string(),
  name: z.string().min(1).max(60),
  icon: AppIcon,
  version: z.number().int().min(1),
  grants: z.array(AppGrant),
  asks: z.array(AppPermission),
  pending: z.array(AppPermission),
  connectors: z.array(AppConnectorUse),
  shortcut: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InstalledApp = z.infer<typeof InstalledApp>;

export type AppDeclaration = { asks: AppPermission[]; connectors: AppConnectorUse[] };

const maxDeclaredConnectors = 50;

const permissionPatterns: [AppPermission, RegExp][] = [
  ["notifications", /\bpolen\??\.notify\b/],
  ["menu_bar", /\bpolen\??\.menuBar\b/],
  ["global_shortcut", /\bpolen\??\.shortcut\b/],
  ["always_on_top", /\bpolen\??\.window\??\.alwaysOnTop\b/],
];

const connectorCallPattern =
  /\bpolen\??\.connectors\??\.call\(\s*(["'`])([A-Za-z0-9_.-]{1,64})\1\s*,\s*(["'`])([A-Za-z0-9_.-]{1,64})\3/g;

export function declaredAsks(content: string): AppDeclaration {
  const asks = permissionPatterns.filter(([, pattern]) => pattern.test(content)).map(([permission]) => permission);
  const seen = new Set<string>();
  const connectors: AppConnectorUse[] = [];
  for (const match of content.matchAll(connectorCallPattern)) {
    const connectorId = match[2];
    const tool = match[4];
    if (!connectorId || !tool) continue;
    const key = `${connectorId}\u0000${tool}`;
    if (seen.has(key)) continue;
    seen.add(key);
    connectors.push({ connectorId, tool });
    if (connectors.length >= maxDeclaredConnectors) break;
  }
  return { asks, connectors };
}

export const InstallAppBody = z.object({
  artifactId: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(60),
  icon: AppIcon,
});
export type InstallAppBody = z.infer<typeof InstallAppBody>;

export const DecideAppGrantBody = z.object({ permission: AppPermission, state: AppGrantState });
export type DecideAppGrantBody = z.infer<typeof DecideAppGrantBody>;

export const AppPreviewQuery = z.object({ theme: ArtifactPreviewTheme.default("light") });

export const AppMenuBarTitle = z.string().trim().min(1).max(24);
export const AppMenuBarBody = z.object({ title: AppMenuBarTitle.nullable() });
export const AppShortcutBody = z.object({ accelerator: AppAccelerator.nullable() });
export const AppAlwaysOnTopBody = z.object({ on: z.boolean() });
export const AppNotifyBody = z.object({
  title: z.string().trim().min(1).max(80),
  body: z.string().max(300).default(""),
});
export type AppNotifyBody = z.infer<typeof AppNotifyBody>;

export const AppConnectorInput = z.record(z.string(), z.json());
export const AppConnectorCallArgs = z.object({
  connectorId: AppConnectorId,
  tool: AppConnectorTool,
  input: AppConnectorInput.default({}),
});
export const AppConnectorCallBody = AppConnectorCallArgs.extend({
  approvalId: z.string().min(1).max(100).optional(),
});
export type AppConnectorCallBody = z.infer<typeof AppConnectorCallBody>;

export const AppConnectorOutput = z.object({ output: z.string(), isError: z.boolean() });
export type AppConnectorOutput = z.infer<typeof AppConnectorOutput>;

export const AppConnectorDenial = z.enum(["not_declared", "not_connected", "signed_out", "blocked", "person_denied"]);
export type AppConnectorDenial = z.infer<typeof AppConnectorDenial>;

export const AppConnectorTarget = z.object({
  connectorId: z.string(),
  connectorName: z.string(),
  tool: z.string(),
  label: z.string(),
});
export type AppConnectorTarget = z.infer<typeof AppConnectorTarget>;

export const AppConnectorCallResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), result: AppConnectorOutput }),
  z.object({ status: z.literal("needs_approval"), approval: Approval, connector: AppConnectorTarget }),
  z.object({ status: z.literal("denied"), reason: AppConnectorDenial }),
]);
export type AppConnectorCallResult = z.infer<typeof AppConnectorCallResult>;

export const AppHostAbility = z.enum(["available", "unavailable", "unknown"]);
export type AppHostAbility = z.infer<typeof AppHostAbility>;

export const AppHostSupport = z.object({
  menuBar: AppHostAbility,
  globalShortcut: AppHostAbility,
  alwaysOnTop: AppHostAbility,
});
export type AppHostSupport = z.infer<typeof AppHostSupport>;

export const AppList = z.object({ apps: z.array(InstalledApp), host: AppHostSupport.nullable() });
export type AppList = z.infer<typeof AppList>;

export const AppDetail = z.object({ app: InstalledApp, host: AppHostSupport.nullable() });
export type AppDetail = z.infer<typeof AppDetail>;

const hostAbilityOf: Partial<Record<AppPermission, keyof AppHostSupport>> = {
  menu_bar: "menuBar",
  global_shortcut: "globalShortcut",
  always_on_top: "alwaysOnTop",
};

export function hostCanGive(host: AppHostSupport | null, permission: AppPermission): boolean {
  const ability = hostAbilityOf[permission];
  return !host || !ability || host[ability] !== "unavailable";
}

export const AppConnectorAccess = z.enum(["read", "write", "unavailable"]);
export type AppConnectorAccess = z.infer<typeof AppConnectorAccess>;

export const AppConnectorInfo = AppConnectorUse.extend({
  connectorName: z.string().nullable(),
  label: z.string().nullable(),
  access: AppConnectorAccess,
});
export type AppConnectorInfo = z.infer<typeof AppConnectorInfo>;

export const AppManifestQuery = z.object({ artifactId: z.string().min(1).max(100) });

export const AppManifest = z.object({
  name: z.string().min(1).max(60),
  asks: z.array(AppPermission),
  connectors: z.array(AppConnectorInfo),
});
export type AppManifest = z.infer<typeof AppManifest>;

export const AppConnectorRule = z.object({
  connectorId: z.string(),
  connectorName: z.string().nullable(),
  tool: z.string(),
  label: z.string().nullable(),
  version: z.number().int().min(1),
  decidedAt: z.string(),
});
export type AppConnectorRule = z.infer<typeof AppConnectorRule>;

export const AppEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("apps.changed") }),
  z.object({ type: z.literal("app.menu_bar"), appId: z.string(), title: AppMenuBarTitle.nullable() }),
  z.object({ type: z.literal("app.always_on_top"), appId: z.string(), on: z.boolean() }),
  z.object({ type: z.literal("app.open"), appId: z.string() }),
  z.object({ type: z.literal("app.notify"), appId: z.string(), title: z.string(), body: z.string() }),
]);
export type AppEvent = z.infer<typeof AppEvent>;

export const appBridgeCallType = "polen:app-call";
export const appBridgeResultType = "polen:app-result";

const AppBridgeCallId = z.string().min(1).max(64);

function bridgeCall<M extends string, A extends z.ZodType>(method: M, args: A) {
  return z.object({ type: z.literal(appBridgeCallType), id: AppBridgeCallId, method: z.literal(method), args });
}

const storageCalls = [
  bridgeCall("storage.get", z.object({ key: ArtifactDataKey })),
  bridgeCall("storage.set", z.object({ key: ArtifactDataKey, value: ArtifactDataValue })),
  bridgeCall("storage.remove", z.object({ key: ArtifactDataKey })),
  bridgeCall("storage.shared.get", z.object({ key: SharedDataKey })),
  bridgeCall("storage.shared.set", z.object({ key: SharedDataKey, value: ArtifactDataValue })),
  bridgeCall("storage.shared.remove", z.object({ key: SharedDataKey })),
  bridgeCall("storage.shared.list", SharedDataListQuery),
] as const;

export const AppBridgeCall = z.discriminatedUnion("method", [
  bridgeCall("permissions.request", z.object({ permission: AppPermission })),
  bridgeCall("notify", AppNotifyBody),
  bridgeCall("menuBar.set", AppMenuBarBody),
  bridgeCall("shortcut.set", AppShortcutBody),
  bridgeCall("window.alwaysOnTop", AppAlwaysOnTopBody),
  ...storageCalls,
  bridgeCall("connectors.call", AppConnectorCallArgs),
]);
export type AppBridgeCall = z.infer<typeof AppBridgeCall>;
export type AppBridgeMethod = AppBridgeCall["method"];
export const appBridgeMethods = AppBridgeCall.options.map((option) => option.shape.method.value);

export const ArtifactStorageCall = z.discriminatedUnion("method", [...storageCalls]);
export type ArtifactStorageCall = z.infer<typeof ArtifactStorageCall>;
export const artifactStorageMethods = ArtifactStorageCall.options.map((option) => option.shape.method.value);

export const appBridgeValues = {
  "permissions.request": AppGrantState,
  notify: z.null().optional(),
  "menuBar.set": z.null().optional(),
  "shortcut.set": z.string().nullable(),
  "window.alwaysOnTop": z.null().optional(),
  "storage.get": ArtifactDataValue.nullable(),
  "storage.set": z.null().optional(),
  "storage.remove": z.null().optional(),
  "storage.shared.get": ArtifactDataValue.nullable(),
  "storage.shared.set": z.null().optional(),
  "storage.shared.remove": z.null().optional(),
  "storage.shared.list": z.array(SharedDataKey),
  "connectors.call": AppConnectorOutput,
} satisfies Record<AppBridgeMethod, z.ZodType>;

export const AppBridgeError = z.enum([
  "invalid_call",
  "not_declared",
  "not_allowed",
  "denied",
  "too_large",
  "not_found",
  "shared_unavailable",
  "failed",
]);
export type AppBridgeError = z.infer<typeof AppBridgeError>;

export const AppBridgeResult = z.object({
  type: z.literal(appBridgeResultType),
  id: AppBridgeCallId,
  ok: z.boolean(),
  value: z.unknown().optional(),
  error: AppBridgeError.optional(),
});
export type AppBridgeResult = z.infer<typeof AppBridgeResult>;
