import { z } from "zod";
import { DriveItemStatus } from "./drive.ts";

export const driveAppScopes = ["drive:read", "drive:write", "offline_access"] as const;
export const DriveAppScope = z.enum(driveAppScopes);
export type DriveAppScope = z.infer<typeof DriveAppScope>;

export const driveAppIssuerPath = "/gateway/drive";
export const driveAppResourcePath = "/gateway/drive/mcp";
export const driveAppAuthorizePath = "/gateway/drive/oauth/authorize";
export const driveAppTokenPath = "/gateway/drive/oauth/token";
export const driveAppRegisterPath = "/gateway/drive/oauth/register";
export const driveAppRevokePath = "/gateway/drive/oauth/revoke";
export const driveAppBlobsPath = "/gateway/drive/blobs";
export const driveAppResourceMetadataPath = `/.well-known/oauth-protected-resource${driveAppResourcePath}`;
export const driveAppServerMetadataPaths = [
  `/.well-known/oauth-authorization-server${driveAppIssuerPath}`,
  `${driveAppIssuerPath}/.well-known/oauth-authorization-server`,
  `/.well-known/openid-configuration${driveAppIssuerPath}`,
  `${driveAppIssuerPath}/.well-known/openid-configuration`,
] as const;

export const driveAppInternalAuthorizePath = "/drive/internal/apps/authorize";
export const driveAppInternalApprovalPath = "/drive/internal/apps/approvals";
export const driveAppApprovalsPath = "/gateway/drive/approvals/";

export const maxDriveAppNameLength = 100;

export const DriveAppPerson = z
  .object({
    sub: z.string().min(1).max(255).nullable(),
    email: z.email().max(320),
    name: z.string().max(200).nullable(),
  })
  .strict();
export type DriveAppPerson = z.infer<typeof DriveAppPerson>;

export const DriveAppAuthorizeParams = z
  .object({
    clientId: z.string().min(1).max(100),
    redirectUri: z.string().min(1).max(2048),
    responseType: z.string().max(40),
    codeChallenge: z.string().max(200),
    codeChallengeMethod: z.string().max(20),
    scope: z.string().max(400).nullable(),
    resource: z.string().max(2048).nullable(),
  })
  .strict();
export type DriveAppAuthorizeParams = z.infer<typeof DriveAppAuthorizeParams>;

export const DriveAppAuthorizeRequest = z
  .object({
    person: DriveAppPerson,
    params: DriveAppAuthorizeParams,
    decision: z.enum(["check", "allow"]),
  })
  .strict();
export type DriveAppAuthorizeRequest = z.infer<typeof DriveAppAuthorizeRequest>;

export const DriveAppAuthorizeError = z.enum([
  "invalid_client",
  "invalid_redirect_uri",
  "invalid_request",
  "invalid_scope",
  "unsupported_response_type",
  "access_denied",
]);
export type DriveAppAuthorizeError = z.infer<typeof DriveAppAuthorizeError>;

export const DriveAppAuthorizeAnswer = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      client: z.object({ id: z.string(), name: z.string().max(maxDriveAppNameLength) }).strict(),
      scopes: z.array(DriveAppScope),
      code: z.string().nullable(),
    })
    .strict(),
  z.object({ ok: z.literal(false), error: DriveAppAuthorizeError, redirectable: z.boolean() }).strict(),
]);
export type DriveAppAuthorizeAnswer = z.infer<typeof DriveAppAuthorizeAnswer>;

export function driveAppScopeList(scope: string | null): string[] {
  return (scope ?? "").split(" ").filter((part) => part.length > 0);
}

export const driveAppWriteTools = [
  "create_folder",
  "create",
  "save_version",
  "comment",
  "publish_page",
  "set_status",
  "rename",
  "edit_comment",
  "delete_comment",
  "import_page",
  "create_screens",
  "create_proposal",
  "write_screen",
  "write_part",
  "link_screens",
  "annotate",
  "resolve",
  "approve",
  "archive",
  "archive_screen",
  "arrange",
  "write_guide",
  "create_board",
  "write_board",
  "reopen",
  "remove_note",
  "update_parts",
  "link_part_copies",
] as const;
export const DriveAppWriteTool = z.enum(driveAppWriteTools);
export type DriveAppWriteTool = z.infer<typeof DriveAppWriteTool>;

export const DriveAppApprovalId = z.string().regex(/^pdw_[A-Za-z0-9_-]{24}$/);

export const maxDriveAppWriteAudienceGroups = 2;

export const DriveAppWriteAudience = z
  .object({
    company: z.boolean(),
    groups: z.array(z.string().max(200)).max(maxDriveAppWriteAudienceGroups),
    groupCount: z.number().int().nonnegative(),
    people: z.number().int().nonnegative(),
  })
  .strict();
export type DriveAppWriteAudience = z.infer<typeof DriveAppWriteAudience>;

export const DriveAppWriteHistory = z
  .object({ versions: z.number().int().positive(), from: z.iso.datetime(), to: z.iso.datetime() })
  .strict();
export type DriveAppWriteHistory = z.infer<typeof DriveAppWriteHistory>;

export const DriveAppWriteSummary = z
  .object({
    tool: DriveAppWriteTool,
    title: z.string().max(200),
    folder: z.string().max(200).nullable(),
    bytes: z.number().int().nonnegative().nullable(),
    preview: z.string().max(400),
    audience: DriveAppWriteAudience.optional(),
    history: DriveAppWriteHistory.optional(),
    status: DriveItemStatus.optional(),
  })
  .strict();
export type DriveAppWriteSummary = z.infer<typeof DriveAppWriteSummary>;

export const DriveAppApprovalDecision = z.enum(["view", "allow_once", "allow_always", "deny"]);
export type DriveAppApprovalDecision = z.infer<typeof DriveAppApprovalDecision>;

export const DriveAppApprovalRequest = z
  .object({ person: DriveAppPerson, approvalId: DriveAppApprovalId, decision: DriveAppApprovalDecision })
  .strict();
export type DriveAppApprovalRequest = z.infer<typeof DriveAppApprovalRequest>;

export const DriveAppApprovalAnswer = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      app: z.string().max(maxDriveAppNameLength),
      summary: DriveAppWriteSummary,
      status: z.enum(["pending", "allowed", "denied"]),
    })
    .strict(),
  z.object({ ok: z.literal(false) }).strict(),
]);
export type DriveAppApprovalAnswer = z.infer<typeof DriveAppApprovalAnswer>;
