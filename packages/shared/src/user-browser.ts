import { z } from "zod";

export const browserExtensionId = "fjkncjpmpfaokcpogiilmnacmakkbmka";
export const userBrowserExtensionUrl = `https://chromewebstore.google.com/detail/${browserExtensionId}`;
export const gatewayBrowsersPath = "/gateway/browsers";
export const userBrowserLinkMessageKey = "code.userBrowser.approval.link";
export const userBrowserToolPrefix = "user_browser_";
export const userBrowserSetupToolName = "user_browser_setup";

export const UserBrowserPhase = z.enum(["off", "starting", "waiting_for_extension", "ready", "failed"]);
export type UserBrowserPhase = z.infer<typeof UserBrowserPhase>;

export const UserBrowserFailure = z.enum(["port_taken", "start_failed"]);
export type UserBrowserFailure = z.infer<typeof UserBrowserFailure>;

export const UserBrowserStatus = z.object({
  allowed: z.boolean(),
  enabled: z.boolean(),
  phase: UserBrowserPhase,
  shared: z.boolean(),
  browser: z.string().nullable(),
  failure: UserBrowserFailure.nullable(),
  extensionUrl: z.string(),
});
export type UserBrowserStatus = z.infer<typeof UserBrowserStatus>;

export const UserBrowserSwitch = z.object({ enabled: z.boolean() }).strict();
export type UserBrowserSwitch = z.infer<typeof UserBrowserSwitch>;

export const UserBrowserAlwaysSite = z.object({
  site: z.string(),
  conversationTitle: z.string().nullable(),
  at: z.string(),
});
export type UserBrowserAlwaysSite = z.infer<typeof UserBrowserAlwaysSite>;

export const ForgetUserBrowserSites = z.union([
  z.object({ site: z.string().min(1).max(300) }).strict(),
  z.object({ all: z.literal(true) }).strict(),
]);
export type ForgetUserBrowserSites = z.infer<typeof ForgetUserBrowserSites>;

export const LinkedBrowser = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  lastSeenAt: z.string().nullable(),
});
export type LinkedBrowser = z.infer<typeof LinkedBrowser>;

export const LinkedBrowserList = z.object({ browsers: z.array(LinkedBrowser) });
export type LinkedBrowserList = z.infer<typeof LinkedBrowserList>;

export const NewLinkedBrowser = z.object({ browser: LinkedBrowser, device: z.string(), url: z.string() });
export type NewLinkedBrowser = z.infer<typeof NewLinkedBrowser>;

export const ConnectedBrowser = z.object({
  id: z.string(),
  name: z.string(),
  browser: z.string().nullable(),
  connectedAt: z.string(),
});
export type ConnectedBrowser = z.infer<typeof ConnectedBrowser>;

export const ConnectedBrowserList = z.object({ browsers: z.array(ConnectedBrowser) });
export type ConnectedBrowserList = z.infer<typeof ConnectedBrowserList>;
