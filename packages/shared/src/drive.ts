import { z } from "zod";
import { OrgId, PersonPicture } from "./org.ts";
import { ArtifactAuthor, ArtifactDataKey, ArtifactDataValue, ArtifactKind, maxArtifactDataValueBytes } from "./work.ts";
import { designFrameIdPattern } from "./design/design.ts";
import { htmlDeckProbeHtml } from "./deck/frame.ts";
import { deckElementIdPattern, deckPieceIds, deckSlideIdPattern } from "./presentation/deck.ts";
import { maxSheetColumns, maxSheetRows, parseRange, rangeAddress } from "./spreadsheet/address.ts";
import { DesignFrameChanges } from "./design/frame-changes.ts";
import { VideoMark } from "./video/mark.ts";
import { videoLimits } from "./video/video.ts";

export const driveItemKinds = ["folder", "conversation", "artifact", "project", "file", "page", "screens"] as const;
export const DriveItemKind = z.enum(driveItemKinds);
export type DriveItemKind = z.infer<typeof DriveItemKind>;

export const driveRoles = ["viewer", "commenter", "editor"] as const;
export const DriveRole = z.enum(driveRoles);
export type DriveRole = z.infer<typeof DriveRole>;

export const driveActions = ["read", "comment", "write", "share", "move", "delete"] as const;
export const DriveAction = z.enum(driveActions);
export type DriveAction = z.infer<typeof DriveAction>;

export const DriveId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export type DriveId = z.infer<typeof DriveId>;

export const maxDriveTitleLength = 200;
export const maxDriveBatch = 200;
export const maxDriveMessageChars = 200_000;
export const maxDriveBlobBytes = 25 * 1024 * 1024;
export const maxDriveFileBytes = 64 * 1024 * 1024;

export const DriveBlobDigest = z.string().regex(/^[a-f0-9]{64}$/);

export const DriveTitle = z.string().trim().min(1).max(maxDriveTitleLength);

export const DrivePersonPicture = PersonPicture.nullable().optional();

export const companyPrincipalId = "everyone";

export const DriveMemberPrincipal = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), id: DriveId }).strict(),
  z.object({ kind: z.literal("group"), id: DriveId }).strict(),
]);
export type DriveMemberPrincipal = z.infer<typeof DriveMemberPrincipal>;

export const DriveCompanyPrincipal = z
  .object({ kind: z.literal("company"), id: z.literal(companyPrincipalId) })
  .strict();
export type DriveCompanyPrincipal = z.infer<typeof DriveCompanyPrincipal>;

export const DrivePrincipal = z.discriminatedUnion("kind", [...DriveMemberPrincipal.options, DriveCompanyPrincipal]);
export type DrivePrincipal = z.infer<typeof DrivePrincipal>;

export const companyPrincipal: DriveCompanyPrincipal = { kind: "company", id: companyPrincipalId };

export const DriveAccess = z.object({
  owner: z.boolean(),
  role: DriveRole.nullable(),
});
export type DriveAccess = z.infer<typeof DriveAccess>;

const roleRank: Record<DriveRole, number> = { viewer: 1, commenter: 2, editor: 3 };

export function highestRole(roles: readonly DriveRole[]): DriveRole | null {
  let best: DriveRole | null = null;
  for (const role of roles) {
    if (best === null || roleRank[role] > roleRank[best]) best = role;
  }
  return best;
}

const minimumRole: Record<Exclude<DriveAction, "delete">, DriveRole> = {
  read: "viewer",
  comment: "commenter",
  write: "editor",
  share: "editor",
  move: "editor",
};

export function canDo(access: DriveAccess, action: DriveAction, kind: DriveItemKind): boolean {
  if (access.owner) return true;
  if (action === "delete") return false;
  if (kind === "conversation" && action === "write") return false;
  if (access.role === null) return false;
  return roleRank[access.role] >= roleRank[minimumRole[action]];
}

export const DriveBlobRef = z
  .object({
    sha256: DriveBlobDigest,
    size: z.number().int().nonnegative().max(maxDriveFileBytes),
    mediaType: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(255),
  })
  .strict();
export type DriveBlobRef = z.infer<typeof DriveBlobRef>;

export const DriveMessage = z
  .object({
    id: z.string().min(1).max(64),
    role: z.enum(["user", "assistant"]),
    text: z.string().max(maxDriveMessageChars),
    attachments: z.array(DriveBlobRef).max(50),
    model: z.string().max(120).nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type DriveMessage = z.infer<typeof DriveMessage>;

export const DriveConversationManifest = z
  .object({
    kind: z.literal("conversation"),
    messages: z.array(DriveMessage).max(5_000),
  })
  .strict();

export const DriveArtifactFile = z.object({ id: z.string().min(1).max(64), blob: DriveBlobRef }).strict();
export type DriveArtifactFile = z.infer<typeof DriveArtifactFile>;

export const maxDriveArtifactFiles = 200;

export const maxDriveRoomFilesPerCall = 20;

export const DriveRoomFiles = z.object({ files: z.array(DriveArtifactFile).max(maxDriveArtifactFiles) }).strict();
export type DriveRoomFiles = z.infer<typeof DriveRoomFiles>;

const DriveRoomFileId = z.string().regex(/^file_[0-9a-z]{16}$/);

export const DriveRoomFilesBody = z
  .object({
    files: z
      .array(z.object({ id: DriveRoomFileId, blob: DriveBlobRef }).strict())
      .min(1)
      .max(maxDriveRoomFilesPerCall),
  })
  .strict();
export type DriveRoomFilesBody = z.infer<typeof DriveRoomFilesBody>;

export const DriveRoomImagesBody = z
  .object({
    fileIds: z.array(DriveRoomFileId).min(1).max(maxDriveRoomFilesPerCall),
  })
  .strict();
export type DriveRoomImagesBody = z.infer<typeof DriveRoomImagesBody>;

export const DriveArtifactManifest = z
  .object({
    kind: z.literal("artifact"),
    artifactKind: ArtifactKind,
    language: z.string().max(40).nullable(),
    content: DriveBlobRef,
    files: z.array(DriveArtifactFile).max(maxDriveArtifactFiles).optional(),
  })
  .strict();

export const DriveProjectManifest = z
  .object({
    kind: z.literal("project"),
    description: z.string().max(2_000),
    instructions: z.string().max(maxDriveMessageChars),
    files: z.array(DriveBlobRef).max(500),
    conversationIds: z.array(DriveId).max(1_000),
  })
  .strict();

export const DriveFileManifest = z
  .object({
    kind: z.literal("file"),
    blob: DriveBlobRef,
  })
  .strict();

export const driveStatuses = ["draft", "in-review", "decided", "delivered", "closed"] as const;
export const DriveItemStatus = z.enum(driveStatuses);
export type DriveItemStatus = z.infer<typeof DriveItemStatus>;

export const driveStatusKinds: readonly DriveItemKind[] = ["page", "screens"];

export function hasDriveStatus(kind: DriveItemKind): boolean {
  return driveStatusKinds.includes(kind);
}

export const maxDriveStatusLabelLength = 80;

export const DriveStatusLabel = z
  .string()
  .trim()
  .max(maxDriveStatusLabelLength)
  .regex(/^(draft|in-review|decided|delivered|closed)(-[a-z0-9]+)*$/);
export type DriveStatusLabel = z.infer<typeof DriveStatusLabel>;

export function statusOfLabel(label: DriveStatusLabel): DriveItemStatus {
  return driveStatuses.find((status) => label === status || label.startsWith(`${status}-`)) ?? "draft";
}

export function statusRank(status: DriveItemStatus): number {
  return driveStatuses.indexOf(status);
}

export const drivePageTabs = ["document", "screens", "plan", "lens", "context"] as const;
export const DrivePageTab = z.enum(drivePageTabs);
export type DrivePageTab = z.infer<typeof DrivePageTab>;

export const drivePageContextTab = "context" satisfies DrivePageTab;

export const drivePageLinkTabs: readonly DrivePageTab[] = ["screens", "document"];

export const maxDrivePageTabVersions = 12;
export const maxDrivePageLinkLength = 2_000;

export const DrivePageLink = z.url({ protocol: /^https$/ }).max(maxDrivePageLinkLength);

export const DrivePageContent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("html"), blob: DriveBlobRef }).strict(),
  z.object({ type: z.literal("link"), url: DrivePageLink, title: DriveTitle }).strict(),
  z.object({ type: z.literal("markdown"), blob: DriveBlobRef }).strict(),
]);
export type DrivePageContent = z.infer<typeof DrivePageContent>;

export const DrivePageTabVersion = z
  .object({
    number: z.number().int().positive(),
    itemVersion: z.number().int().positive(),
    content: DrivePageContent,
    label: DriveStatusLabel.nullable(),
    authorId: DriveId,
    createdAt: z.iso.datetime(),
  })
  .strict();
export type DrivePageTabVersion = z.infer<typeof DrivePageTabVersion>;

const DrivePageTrail = z.array(DrivePageTabVersion).max(maxDrivePageTabVersions);

export const DrivePageManifest = z
  .object({
    kind: z.literal("page"),
    tabs: z
      .object({
        document: DrivePageTrail.optional(),
        screens: DrivePageTrail.optional(),
        plan: DrivePageTrail.optional(),
        lens: DrivePageTrail.optional(),
        context: DrivePageTrail.optional(),
      })
      .strict(),
  })
  .strict();
export type DrivePageManifest = z.infer<typeof DrivePageManifest>;

export function drivePageTrail(manifest: DrivePageManifest, tab: DrivePageTab): DrivePageTabVersion[] {
  return manifest.tabs[tab] ?? [];
}

export function drivePageAddress(title: string): string {
  return (
    foldForAddress(title)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, maxDriveTitleLength) || foldForAddress(title).trim()
  );
}

function foldForAddress(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export const DriveManifest = z.discriminatedUnion("kind", [
  DriveConversationManifest,
  DriveArtifactManifest,
  DriveProjectManifest,
  DriveFileManifest,
  DrivePageManifest,
]);
export type DriveManifest = z.infer<typeof DriveManifest>;

export function driveBlobRefs(manifest: DriveManifest): DriveBlobRef[] {
  switch (manifest.kind) {
    case "conversation":
      return manifest.messages.flatMap((message) => message.attachments);
    case "artifact":
      return [manifest.content, ...(manifest.files ?? []).map((file) => file.blob)];
    case "project":
      return manifest.files;
    case "file":
      return [manifest.blob];
    case "page":
      return drivePageTabs.flatMap((tab) =>
        drivePageTrail(manifest, tab).flatMap((version) =>
          version.content.type === "link" ? [] : [version.content.blob],
        ),
      );
  }
}

export const DriveBlobUpload = z.object({ sha256: DriveBlobDigest, size: z.number().int().nonnegative() });
export type DriveBlobUpload = z.infer<typeof DriveBlobUpload>;

export const maxDriveItemReaders = 3;
export const maxDriveTeamNameLength = 200;
export const maxDriveReaderNameLength = 320;

export const DriveItemReaders = z.object({
  count: z.number().int().nonnegative(),
  company: z.boolean().optional(),
  companyRole: DriveRole.optional(),
  people: z
    .array(z.object({ id: DriveId, name: z.string().max(maxDriveReaderNameLength), picture: DrivePersonPicture }))
    .max(maxDriveItemReaders),
});
export type DriveItemReaders = z.infer<typeof DriveItemReaders>;

export const DriveItem = z.object({
  id: DriveId,
  kind: DriveItemKind,
  artifactKind: ArtifactKind.optional(),
  title: DriveTitle,
  parentId: DriveId.nullable(),
  ownerId: DriveId.nullable(),
  ownerName: z.string().max(320).nullable().optional(),
  ownerPicture: DrivePersonPicture,
  editorId: DriveId.optional(),
  editorName: z.string().max(320).nullable().optional(),
  editorPicture: DrivePersonPicture,
  childCount: z.number().int().nonnegative().optional(),
  teamFolder: z.boolean(),
  teamName: z.string().max(maxDriveTeamNameLength).optional(),
  currentVersion: z.number().int().nonnegative(),
  access: DriveAccess,
  starred: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  trashedAt: z.iso.datetime().nullable(),
  trashedBy: z.object({ id: DriveId, name: z.string().max(320), picture: DrivePersonPicture }).optional(),
  held: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  offlineCopyOf: z.iso.datetime().optional(),
  readers: DriveItemReaders.optional(),
  status: DriveItemStatus.optional(),
  statusLabel: DriveStatusLabel.optional(),
});
export type DriveItem = z.infer<typeof DriveItem>;

export const DriveVersionMadeBy = ArtifactAuthor;
export type DriveVersionMadeBy = z.infer<typeof DriveVersionMadeBy>;

export const DriveVersion = z.object({
  itemId: DriveId,
  number: z.number().int().positive(),
  authorId: DriveId,
  madeBy: DriveVersionMadeBy.optional(),
  manifest: DriveManifest,
  createdAt: z.iso.datetime(),
  adminAuthorIds: z.array(DriveId).optional(),
});
export type DriveVersion = z.infer<typeof DriveVersion>;

export const maxDriveVersionList = 500;

export const DriveVersionSummary = z.object({
  number: z.number().int().positive(),
  author: z.object({ id: DriveId, name: z.string().max(200).nullable(), email: z.string().max(320) }).nullable(),
  madeBy: DriveVersionMadeBy.optional(),
  createdAt: z.iso.datetime(),
  frames: DesignFrameChanges.optional(),
});
export type DriveVersionSummary = z.infer<typeof DriveVersionSummary>;

export const DriveVersionList = z.object({ versions: z.array(DriveVersionSummary).max(maxDriveVersionList) });
export type DriveVersionList = z.infer<typeof DriveVersionList>;

export const RestoreVersionBody = z.object({ baseVersion: z.number().int().nonnegative() }).strict();

export const CreateFolderBody = z
  .object({
    title: DriveTitle,
    parentId: DriveId.nullable(),
    teamGroupId: DriveId.optional(),
  })
  .strict();

export const maxDriveTeamFolders = 500;

export const DriveTeamFolders = z.object({
  items: z.array(DriveItem).max(maxDriveTeamFolders),
  canCreate: z.boolean(),
});
export type DriveTeamFolders = z.infer<typeof DriveTeamFolders>;

export const maxDriveNewMentions = 20;

const NewMentions = z.array(DriveId).max(maxDriveNewMentions);

export const MoveIntoDriveBody = z
  .object({
    title: DriveTitle,
    parentId: DriveId.nullable(),
    manifest: DriveManifest,
    madeBy: DriveVersionMadeBy.optional(),
    mentions: NewMentions.optional(),
  })
  .strict();

export const WriteVersionBody = z
  .object({
    baseVersion: z.number().int().nonnegative(),
    manifest: DriveManifest,
    madeBy: DriveVersionMadeBy.optional(),
    mentions: NewMentions.optional(),
  })
  .strict();

export const maxDrivePageHtmlChars = 900_000;
export const maxDrivePageMarkdownChars = 200_000;

export const PublishPageBody = z
  .object({
    title: DriveTitle,
    folderId: DriveId.nullable(),
    tab: DrivePageTab,
    html: z.string().min(1).max(maxDrivePageHtmlChars).optional(),
    blob: DriveBlobRef.optional(),
    link: z.object({ url: DrivePageLink, title: DriveTitle }).strict().optional(),
    markdown: z.string().min(1).max(maxDrivePageMarkdownChars).optional(),
    label: DriveStatusLabel.optional(),
    reopen: z.boolean().default(false),
    madeBy: DriveVersionMadeBy.optional(),
  })
  .strict()
  .refine(
    (body) => [body.html, body.blob, body.link, body.markdown].filter((value) => value !== undefined).length === 1,
    { message: "Send exactly one of html, blob, link or markdown." },
  )
  .refine((body) => body.link === undefined || drivePageLinkTabs.includes(body.tab), {
    message: "Only the screens and document tabs take a link.",
  })
  .refine((body) => (body.markdown !== undefined) === (body.tab === drivePageContextTab), {
    message: "The context tab takes markdown, and only the context tab does.",
  });
export type PublishPageBody = z.infer<typeof PublishPageBody>;

export const DrivePagePublished = z.object({
  item: DriveItem,
  created: z.boolean(),
  tab: DrivePageTab,
  tabVersion: z.number().int().positive(),
  unchanged: z.boolean(),
  status: DriveItemStatus,
  statusMoved: z.boolean(),
});
export type DrivePagePublished = z.infer<typeof DrivePagePublished>;

export const SetStatusBody = z.object({ label: DriveStatusLabel, reopen: z.boolean().default(false) }).strict();
export type SetStatusBody = z.infer<typeof SetStatusBody>;

export const maxDriveStatusHistory = 200;

export const DriveStatusChange = z.object({
  status: DriveItemStatus,
  label: DriveStatusLabel,
  previous: DriveItemStatus.nullable(),
  reopened: z.boolean(),
  by: z.object({ id: DriveId, name: z.string().max(200).nullable(), email: z.string().max(320) }).nullable(),
  at: z.iso.datetime(),
});
export type DriveStatusChange = z.infer<typeof DriveStatusChange>;

export const DriveStatusHistory = z.object({
  status: DriveItemStatus,
  label: DriveStatusLabel,
  history: z.array(DriveStatusChange).max(maxDriveStatusHistory),
});
export type DriveStatusHistory = z.infer<typeof DriveStatusHistory>;

export const DriveStatusSet = z.object({ item: DriveItem, moved: z.boolean() });
export type DriveStatusSet = z.infer<typeof DriveStatusSet>;

export const DriveAlias = z
  .string()
  .trim()
  .max(200)
  .regex(/^[a-z][a-z0-9-]*:[A-Za-z0-9._~-]+$/);
export type DriveAlias = z.infer<typeof DriveAlias>;

export const maxDriveImportEntries = 60;

export const ImportPageEntry = z
  .object({
    ref: z.string().trim().min(1).max(100),
    tab: DrivePageTab,
    at: z.iso.datetime(),
    label: DriveStatusLabel.optional(),
    html: z.string().min(1).max(maxDrivePageHtmlChars).optional(),
    blob: DriveBlobRef.optional(),
    link: z.object({ url: DrivePageLink, title: DriveTitle }).strict().optional(),
  })
  .strict()
  .refine((entry) => [entry.html, entry.blob, entry.link].filter((value) => value !== undefined).length === 1, {
    message: "Send exactly one of html, blob or link.",
  })
  .refine((entry) => entry.link === undefined || drivePageLinkTabs.includes(entry.tab), {
    message: "Only the screens and document tabs take a link.",
  })
  .refine((entry) => entry.tab !== drivePageContextTab, {
    message: "The context tab is not imported.",
  });
export type ImportPageEntry = z.infer<typeof ImportPageEntry>;

export const ImportPageBody = z
  .object({
    alias: DriveAlias,
    title: DriveTitle,
    folderId: DriveId,
    entries: z.array(ImportPageEntry).max(maxDriveImportEntries),
    status: z.object({ label: DriveStatusLabel, at: z.iso.datetime() }).strict().optional(),
    source: z
      .object({ owner: z.string().trim().max(100).optional(), seat: z.string().trim().max(200).optional() })
      .strict()
      .optional(),
    madeBy: DriveVersionMadeBy.optional(),
  })
  .strict();
export type ImportPageBody = z.infer<typeof ImportPageBody>;

export const DriveAliasOpened = z.object({ item: DriveItem });
export type DriveAliasOpened = z.infer<typeof DriveAliasOpened>;

export const DrivePageImported = z.object({
  item: DriveItem,
  created: z.boolean(),
  imported: z.array(z.string()),
  skipped: z.array(z.string()),
});
export type DrivePageImported = z.infer<typeof DrivePageImported>;

export const MoveItemsBody = z
  .object({
    itemIds: z.array(DriveId).min(1).max(maxDriveBatch),
    parentId: DriveId.nullable(),
    confirmAccessChange: z.boolean().default(false),
  })
  .strict();

export const maxDriveTrashList = 500;

export const TrashItemsBody = z.object({ itemIds: z.array(DriveId).min(1).max(maxDriveBatch) }).strict();
export type TrashItemsBody = z.infer<typeof TrashItemsBody>;

export const DriveTrashed = z.object({ trashed: z.number().int().nonnegative() });
export type DriveTrashed = z.infer<typeof DriveTrashed>;

export const DriveTrash = z.object({
  items: z.array(DriveItem).max(maxDriveTrashList),
  trashDays: z.number().int().min(1).max(365),
});
export type DriveTrash = z.infer<typeof DriveTrash>;

export const GrantBody = z
  .object({
    principal: DrivePrincipal,
    role: DriveRole.nullable(),
  })
  .strict();

export const DrivePrincipalSummary = z.object({
  principal: DriveMemberPrincipal,
  name: z.string().max(200),
  email: z.string().max(320).nullable(),
  members: z.number().int().nonnegative().nullable(),
  picture: DrivePersonPicture,
  agent: z.literal(true).optional(),
});
export type DrivePrincipalSummary = z.infer<typeof DrivePrincipalSummary>;

export const DriveAccessEntry = DrivePrincipalSummary.extend({
  role: DriveRole,
  inheritedFrom: z.object({ id: DriveId, title: DriveTitle }).nullable(),
});
export type DriveAccessEntry = z.infer<typeof DriveAccessEntry>;

export const DriveAccessRequest = z.object({
  person: z.object({
    id: DriveId,
    name: z.string().max(200),
    email: z.string().max(320),
    picture: DrivePersonPicture,
  }),
  role: DriveRole,
  createdAt: z.iso.datetime(),
});
export type DriveAccessRequest = z.infer<typeof DriveAccessRequest>;

export const DriveCompanyAccess = z.object({
  role: DriveRole,
  people: z.number().int().nonnegative(),
  inheritedFrom: z.object({ id: DriveId, title: DriveTitle }).nullable(),
});
export type DriveCompanyAccess = z.infer<typeof DriveCompanyAccess>;

export const AccessRequestBody = z.object({ role: DriveRole }).strict();

export const DriveAccessList = z.object({
  owner: z
    .object({
      id: DriveId,
      name: z.string().max(200).nullable(),
      email: z.string().max(320),
      picture: DrivePersonPicture,
    })
    .nullable(),
  entries: z.array(DriveAccessEntry),
  company: DriveCompanyAccess.nullable().optional(),
  canShare: z.boolean(),
  requests: z.array(DriveAccessRequest).max(200).optional(),
});
export type DriveAccessList = z.infer<typeof DriveAccessList>;

export const DriveDirectoryQuery = z.object({
  q: z.string().trim().min(1).max(100),
});

export const maxDrivePersonFaces = 200;

export const DrivePersonFacesQuery = z
  .object({
    org: z.array(OrgId).max(maxDrivePersonFaces).default([]),
    person: z.array(DriveId).max(maxDrivePersonFaces).default([]),
  })
  .refine((query) => query.org.length + query.person.length > 0, { message: "ask for at least one person" })
  .refine((query) => query.org.length + query.person.length <= maxDrivePersonFaces, {
    message: "too many people at once",
  });
export type DrivePersonFacesQuery = z.infer<typeof DrivePersonFacesQuery>;

export const DrivePersonFace = z.object({ orgId: OrgId.nullable(), id: DriveId, picture: DrivePersonPicture });
export type DrivePersonFace = z.infer<typeof DrivePersonFace>;

export const DrivePersonFaces = z.object({ faces: z.array(DrivePersonFace).max(maxDrivePersonFaces) });
export type DrivePersonFaces = z.infer<typeof DrivePersonFaces>;

export const DriveSharedOrder = z.enum(["newest", "oldest"]);
export type DriveSharedOrder = z.infer<typeof DriveSharedOrder>;

export const DriveSharedQuery = z.object({
  q: z.string().trim().max(200).default(""),
  order: DriveSharedOrder.default("newest"),
});
export type DriveSharedQuery = z.infer<typeof DriveSharedQuery>;

export const DriveSearchQuery = z.object({
  q: z.string().trim().min(1).max(300),
  kinds: z.array(DriveItemKind).max(driveItemKinds.length).default([]),
  ownerId: DriveId.optional(),
  folderId: DriveId.optional(),
  modifiedAfter: z.iso.datetime().optional(),
  modifiedBefore: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type DriveSearchQuery = z.infer<typeof DriveSearchQuery>;

export const DriveSearchResult = z.object({
  item: DriveItem,
  snippet: z.string().max(600),
  path: z.array(DriveTitle).max(20),
});
export type DriveSearchResult = z.infer<typeof DriveSearchResult>;

export const DriveSearchResults = z.object({ results: z.array(DriveSearchResult).max(50) });
export type DriveSearchResults = z.infer<typeof DriveSearchResults>;

export const driveToolNames = { search: "drive_search", read: "drive_read" } as const;

export const maxDriveAnswerResults = 10;
export const maxDriveAnswerChars = 20_000;

export const DriveAnswerStatus = z.object({ enabled: z.boolean() });
export type DriveAnswerStatus = z.infer<typeof DriveAnswerStatus>;

export const DriveAnswerSearchQuery = z.object({
  q: z.string().trim().min(1).max(300),
  kinds: z.array(DriveItemKind).max(driveItemKinds.length).default([]),
  limit: z.coerce.number().int().min(1).max(maxDriveAnswerResults).default(8),
});
export type DriveAnswerSearchQuery = z.infer<typeof DriveAnswerSearchQuery>;

export const DriveAnswerView = z.enum(["text", "source"]);
export type DriveAnswerView = z.infer<typeof DriveAnswerView>;

export const maxDriveAnswerFind = 200;

export const DriveAnswerReadQuery = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  view: DriveAnswerView.default("text"),
  find: z.string().trim().min(1).max(maxDriveAnswerFind).optional(),
});
export type DriveAnswerReadQuery = z.infer<typeof DriveAnswerReadQuery>;

export const DriveAnswerImage = z.object({
  mediaType: z.string().min(1).max(200),
  size: z.number().int().nonnegative(),
});
export type DriveAnswerImage = z.infer<typeof DriveAnswerImage>;

export const DriveAnswerRead = z.object({
  item: DriveItem,
  path: z.array(DriveTitle).max(20),
  text: z.string().max(maxDriveAnswerChars),
  offset: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  image: DriveAnswerImage.nullable().optional(),
  view: DriveAnswerView.optional(),
  sourceTotal: z.number().int().nonnegative().nullable().optional(),
  matches: z.number().int().nonnegative().nullable().optional(),
});
export type DriveAnswerRead = z.infer<typeof DriveAnswerRead>;

export const DriveSaveSource = z.enum(["conversation", "artifact", "file"]);
export type DriveSaveSource = z.infer<typeof DriveSaveSource>;

export const DriveSaveBody = z
  .object({
    kind: DriveSaveSource,
    id: z.string().min(1).max(64),
    parentId: DriveId.nullable().default(null),
    includeAttachments: z.boolean().default(true),
  })
  .strict();
export type DriveSaveBody = z.infer<typeof DriveSaveBody>;

export const DriveLink = z.object({
  kind: DriveSaveSource,
  localId: z.string(),
  itemId: DriveId,
  version: z.number().int().positive(),
  savedAt: z.iso.datetime(),
  includeAttachments: z.boolean(),
  syncError: z.string().nullable(),
  syncedVersion: z.number().int().positive().optional(),
});
export type DriveLink = z.infer<typeof DriveLink>;

export const DriveSaveResult = z.object({ item: DriveItem, link: DriveLink });
export type DriveSaveResult = z.infer<typeof DriveSaveResult>;

export const DriveEditOpened = z.object({ conversationId: z.string().min(1), artifactId: z.string().min(1) });
export type DriveEditOpened = z.infer<typeof DriveEditOpened>;

export const DriveEditState = z.enum(["saving", "saved", "conflict", "live", "failed"]);
export type DriveEditState = z.infer<typeof DriveEditState>;

export const maxDriveEditVersions = 1000;

export const DriveEditVersion = z.object({
  local: z.number().int().positive(),
  drive: z.number().int().positive(),
});
export type DriveEditVersion = z.infer<typeof DriveEditVersion>;

export const DriveEdit = z.object({
  itemId: DriveId,
  artifactId: z.string().min(1),
  driveVersion: z.number().int().positive(),
  state: DriveEditState,
  error: z.string().nullable(),
  versions: z.array(DriveEditVersion).max(maxDriveEditVersions),
});
export type DriveEdit = z.infer<typeof DriveEdit>;

export const DriveEditChoice = z.enum(["keep_drive", "save_mine"]);
export type DriveEditChoice = z.infer<typeof DriveEditChoice>;

export const ResolveEditBody = z.object({ choice: DriveEditChoice }).strict();
export type ResolveEditBody = z.infer<typeof ResolveEditBody>;

export const driveErrorCodes = [
  "invalid",
  "not_found",
  "forbidden",
  "version_conflict",
  "access_change_unconfirmed",
  "unknown_principal",
  "already_has_access",
  "held",
  "last_editor",
  "ai_reading_off",
  "blob_missing",
  "device_revoked",
  "signed_out",
  "unavailable",
  "value_too_large",
  "storage_full",
  "proposal_closed",
  "read_only",
  "page_exists",
  "room_not_seeded",
  "room_exists",
  "room_changed",
  "room_live",
] as const;
export const DriveErrorCode = z.enum(driveErrorCodes);

export const documentRoomSocketPath = "/api/drive/room-socket";

export const DocumentRoomIdentity = z.string().regex(/^[A-Za-z0-9_-]{16}$/);

export const DocumentRoomStatus = z
  .object({ identity: DocumentRoomIdentity.nullable(), currentVersion: z.number().int().min(0) })
  .strict();
export type DocumentRoomStatus = z.infer<typeof DocumentRoomStatus>;

export const DocumentRoomSeed = z
  .object({ baseVersion: z.number().int().min(1), state: z.base64().max(48 * 1024 * 1024) })
  .strict();
export type DocumentRoomSeed = z.infer<typeof DocumentRoomSeed>;

export const DocumentRoomSeeded = z.object({ identity: DocumentRoomIdentity }).strict();
export type DocumentRoomSeeded = z.infer<typeof DocumentRoomSeeded>;

export const DocumentRoomTicketRequest = z.object({ identity: DocumentRoomIdentity }).strict();

export const DocumentRoomTicket = z.object({ ticket: z.string().min(20).max(200) }).strict();
export type DocumentRoomTicket = z.infer<typeof DocumentRoomTicket>;

export const DocumentRoomEntry = DocumentRoomStatus.extend({ ticket: DocumentRoomTicket.shape.ticket.optional() });
export type DocumentRoomEntry = z.infer<typeof DocumentRoomEntry>;
export type DriveErrorCode = z.infer<typeof DriveErrorCode>;

export const DriveError = z.object({ error: DriveErrorCode });
export type DriveError = z.infer<typeof DriveError>;

export const DriveMe = z.object({
  id: DriveId,
  email: z.email(),
  name: z.string().nullable(),
  screensReadOnly: z.boolean().optional(),
});
export type DriveMe = z.infer<typeof DriveMe>;

export const DrivePolicy = z
  .object({
    sharing: z.enum(["editors", "owners"]),
    teamFolders: z.enum(["admins", "everyone"]),
    trashDays: z.number().int().min(1).max(365),
    offlineCopyDays: z.number().int().min(1).max(365).nullable(),
    aiReadsDrive: z.boolean().default(true),
    appWrites: z.enum(["allow", "ask", "deny"]).default("ask"),
    screensReadOnly: z.boolean().default(false),
  })
  .strict();
export type DrivePolicy = z.infer<typeof DrivePolicy>;

export const defaultDrivePolicy: DrivePolicy = {
  sharing: "editors",
  teamFolders: "admins",
  trashDays: 30,
  offlineCopyDays: 30,
  aiReadsDrive: true,
  appWrites: "ask",
  screensReadOnly: false,
};

export const maxDriveAuditPage = 200;

export const DriveAuditQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(maxDriveAuditPage).default(50),
  action: z
    .string()
    .regex(/^[a-z_]+\.[a-z_]+$/)
    .max(64)
    .optional(),
  personId: DriveId.optional(),
  itemId: DriveId.optional(),
});
export type DriveAuditQuery = z.infer<typeof DriveAuditQuery>;

export const DriveAuditEvent = z.object({
  seq: z.number().int().positive(),
  at: z.iso.datetime(),
  actor: z
    .object({
      id: DriveId,
      name: z.string().max(200).nullable(),
      email: z.string().max(320),
      picture: DrivePersonPicture,
    })
    .nullable(),
  action: z.string().max(64),
  item: z.object({ id: DriveId, title: z.string().max(200) }).nullable(),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});
export type DriveAuditEvent = z.infer<typeof DriveAuditEvent>;

export const DriveAuditPage = z.object({
  events: z.array(DriveAuditEvent).max(maxDriveAuditPage),
  next: z.number().int().positive().nullable(),
});
export type DriveAuditPage = z.infer<typeof DriveAuditPage>;

export const maxDriveHolds = 500;
export const maxDriveAdminMatches = 20;

export const DriveHoldKind = z.enum(["person", "folder"]);
export type DriveHoldKind = z.infer<typeof DriveHoldKind>;

export const DriveHoldTarget = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("person"),
    person: z.object({
      id: DriveId,
      name: z.string().max(200).nullable(),
      email: z.string().max(320),
      picture: DrivePersonPicture,
    }),
  }),
  z.object({ kind: z.literal("folder"), folder: z.object({ id: DriveId, title: DriveTitle }) }),
]);
export type DriveHoldTarget = z.infer<typeof DriveHoldTarget>;

export const DriveHoldCount = z.object({
  items: z.number().int().nonnegative(),
  inTrash: z.number().int().nonnegative(),
});
export type DriveHoldCount = z.infer<typeof DriveHoldCount>;

export const DriveHold = DriveHoldCount.extend({
  id: DriveId,
  name: z.string().min(1).max(120),
  note: z.string().max(2000).nullable(),
  target: DriveHoldTarget,
  createdAt: z.iso.datetime(),
  createdBy: z.object({ id: DriveId, name: z.string().max(200).nullable() }),
});
export type DriveHold = z.infer<typeof DriveHold>;

export const DriveHoldList = z.object({ holds: z.array(DriveHold).max(maxDriveHolds) });
export type DriveHoldList = z.infer<typeof DriveHoldList>;

export const CreateHoldBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    note: z.string().trim().max(2000).nullable().optional(),
    target: z.object({ kind: DriveHoldKind, id: DriveId }).strict(),
  })
  .strict();
export type CreateHoldBody = z.infer<typeof CreateHoldBody>;

export const DriveHoldPreviewQuery = z.object({ kind: DriveHoldKind, id: DriveId });

export const DriveAdminPerson = z.object({
  id: DriveId,
  name: z.string().max(200).nullable(),
  email: z.string().max(320),
  picture: DrivePersonPicture,
  active: z.boolean(),
  inactiveSince: z.iso.datetime().nullable(),
});
export type DriveAdminPerson = z.infer<typeof DriveAdminPerson>;

export const DriveAdminPeople = z.object({ people: z.array(DriveAdminPerson).max(maxDriveAdminMatches) });
export type DriveAdminPeople = z.infer<typeof DriveAdminPeople>;

export const DriveAdminFolder = z.object({
  id: DriveId,
  title: DriveTitle,
  ownerName: z.string().max(320).nullable(),
  teamFolder: z.boolean(),
  path: z.array(DriveTitle).max(20),
});
export type DriveAdminFolder = z.infer<typeof DriveAdminFolder>;

export const DriveAdminFolders = z.object({ folders: z.array(DriveAdminFolder).max(maxDriveAdminMatches) });
export type DriveAdminFolders = z.infer<typeof DriveAdminFolders>;

export const DriveAdminMatchQuery = z.object({ q: z.string().trim().min(1).max(100) });

export const DriveClientPolicy = z.object({
  offlineCopyDays: z.number().int().min(1).max(365).nullable(),
});
export type DriveClientPolicy = z.infer<typeof DriveClientPolicy>;

export const maxDriveOfflineList = 500;

export const DriveOfflineList = z.object({
  days: z.number().int().min(1).max(365).nullable(),
  items: z.array(z.object({ item: DriveItem, openedAt: z.iso.datetime() })).max(maxDriveOfflineList),
});
export type DriveOfflineList = z.infer<typeof DriveOfflineList>;

export const maxDriveComments = 1000;
export const maxDriveCommentChars = 4000;
export const maxDriveCommentMentions = 20;
export const maxDriveMentionResults = 8;

export const DriveCommentAnchor = z
  .object({
    messageId: z.string().min(1).max(64),
    quote: z.string().trim().min(1).max(500),
  })
  .strict();
export type DriveCommentAnchor = z.infer<typeof DriveCommentAnchor>;

export const maxDrivePassageQuoteChars = 500;
export const maxDrivePassageContextChars = 32;

export const DrivePagePassage = z
  .object({
    tab: DrivePageTab,
    quote: z.string().trim().min(1).max(maxDrivePassageQuoteChars),
    prefix: z.string().max(maxDrivePassageContextChars).optional(),
    suffix: z.string().max(maxDrivePassageContextChars).optional(),
  })
  .strict();
export type DrivePagePassage = z.infer<typeof DrivePagePassage>;

export const DriveFrameElement = z
  .object({
    path: z
      .string()
      .max(320)
      .regex(/^\d{1,4}(\.\d{1,4}){0,63}$/),
    selector: z.string().max(80),
    label: z.string().max(120),
    html: z.string().max(htmlDeckProbeHtml),
  })
  .strict();
export type DriveFrameElement = z.infer<typeof DriveFrameElement>;

export const DrivePagePiece = z
  .object({
    tab: DrivePageTab,
    point: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict(),
    element: DriveFrameElement,
  })
  .strict();
export type DrivePagePiece = z.infer<typeof DrivePagePiece>;
export type PagePieceTarget = Pick<DriveFrameElement, "path" | "selector" | "label">;

export const pagePassageMarksType = "polen:page-passage-marks";
export const pagePassageCommentType = "polen:page-passage-comment";
export const pagePassageFocusType = "polen:page-passage-focus";

export const pagePieceCommentType = "polen:page-piece-comment";

export const PagePassageFromFrame = z.discriminatedUnion("type", [
  z.object({ type: z.literal(pagePieceCommentType), piece: DrivePagePiece.omit({ tab: true }) }).strict(),
  z.object({ type: z.literal(pagePassageCommentType), passage: DrivePagePassage.omit({ tab: true }) }).strict(),
  z.object({ type: z.literal(pagePassageFocusType), commentId: DriveId }).strict(),
]);
export type PagePassageFromFrame = z.infer<typeof PagePassageFromFrame>;

export type PagePassageMarks = {
  type: typeof pagePassageMarksType;
  marks: { commentId: string; pin: number; label: string; quote: string; prefix?: string; suffix?: string }[];
  pieces: { commentId: string; pin: number; label: string; point: DrivePagePiece["point"]; element: PagePieceTarget }[];
  draft: { point: DrivePagePiece["point"]; element: PagePieceTarget } | null;
  pointing: boolean;
  focused: string | null;
  comment: string | null;
};

export const maxDriveCommentPieces = 20;
export const maxDriveCommentCategoryLength = 40;

export const DriveScreenAnchor = z
  .object({
    screen: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9][a-z0-9-]*$/),
    version: z.number().int().positive(),
    els: z.array(z.string().trim().min(1).max(120)).min(1).max(maxDriveCommentPieces).optional(),
    point: z
      .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
      .strict()
      .optional(),
  })
  .strict();
export type DriveScreenAnchor = z.infer<typeof DriveScreenAnchor>;

export const DriveRowAnchor = z
  .object({
    block: z.string().min(1).max(64),
    row: z.string().regex(/^[a-z0-9]{6,24}$/),
    quote: z.string().trim().min(1).max(maxDrivePassageQuoteChars),
  })
  .strict();
export type DriveRowAnchor = z.infer<typeof DriveRowAnchor>;

export const DriveBlockAnchorKind = z.enum([
  "paragraph",
  "heading",
  "quote",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "codeBlock",
  "image",
]);
export type DriveBlockAnchorKind = z.infer<typeof DriveBlockAnchorKind>;

export const DriveBlockAnchor = z
  .object({
    block: z.string().min(1).max(64),
    kind: DriveBlockAnchorKind,
    span: z.enum(["passage", "block"]),
    quote: z.string().trim().max(maxDrivePassageQuoteChars),
  })
  .strict()
  .refine((anchor) => anchor.span === "block" || anchor.quote.length > 0);
export type DriveBlockAnchor = z.infer<typeof DriveBlockAnchor>;

export const DriveFrameAnchor = z
  .object({
    frame: z.string().regex(designFrameIdPattern),
    point: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict(),
    element: DriveFrameElement.optional(),
  })
  .strict();
export type DriveFrameAnchor = z.infer<typeof DriveFrameAnchor>;

export const maxDriveSlideLabelChars = 120;

export const DriveSlidePiece = z
  .object({
    id: z.union([z.enum(deckPieceIds), z.string().regex(deckElementIdPattern)]).optional(),
    element: DriveFrameElement.optional(),
    label: z.string().trim().max(maxDriveSlideLabelChars),
  })
  .strict()
  .refine((piece) => (piece.id === undefined) !== (piece.element === undefined));
export type DriveSlidePiece = z.infer<typeof DriveSlidePiece>;

export const DriveSlideAnchor = z
  .object({
    slide: z.string().regex(deckSlideIdPattern),
    title: z.string().trim().max(maxDriveSlideLabelChars),
    piece: DriveSlidePiece.optional(),
  })
  .strict();
export type DriveSlideAnchor = z.infer<typeof DriveSlideAnchor>;

export const DriveVideoAnchor = z
  .object({
    scene: z.string().regex(deckSlideIdPattern),
    title: z.string().trim().max(maxDriveSlideLabelChars),
    seconds: z.number().min(0).max(videoLimits.totalSeconds),
    at: z.number().min(0).max(videoLimits.totalSeconds),
    mark: VideoMark,
    element: DriveFrameElement.optional(),
  })
  .strict();
export type DriveVideoAnchor = z.infer<typeof DriveVideoAnchor>;

export const maxDriveFilmSeconds = 4 * 60 * 60;

export const DriveFilmAnchor = z.object({ at: z.number().min(0).max(maxDriveFilmSeconds), mark: VideoMark }).strict();
export type DriveFilmAnchor = z.infer<typeof DriveFilmAnchor>;

const driveFilmTypes: ReadonlySet<string> = new Set(["video/mp4", "video/webm", "video/quicktime", "video/ogg"]);

export function isDriveFilm(file: Pick<DriveBlobRef, "mediaType">): boolean {
  return driveFilmTypes.has((file.mediaType.split(";")[0] ?? "").trim().toLowerCase());
}

export const driveBoardPieceKinds = ["note", "shape", "text", "line", "arrow", "drawing", "image", "frame"] as const;
export const DriveBoardPieceKind = z.enum(driveBoardPieceKinds);
export type DriveBoardPieceKind = z.infer<typeof DriveBoardPieceKind>;

export const maxDriveBoardLabelChars = 120;

export const DriveBoardAnchor = z
  .object({
    piece: z.string().min(1).max(100),
    kind: DriveBoardPieceKind,
    label: z.string().trim().max(maxDriveBoardLabelChars),
  })
  .strict();
export type DriveBoardAnchor = z.infer<typeof DriveBoardAnchor>;

export const maxDriveCellLabelChars = 120;

function canonicalRange(text: string): boolean {
  const range = parseRange(text);
  return range !== null && rangeAddress(range) === text;
}

export const DriveCellAnchor = z
  .object({
    sheet: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    sheetName: z.string().trim().min(1).max(31),
    range: z.string().max(24).refine(canonicalRange),
    header: z.string().trim().max(maxDriveCellLabelChars),
    quote: z.string().trim().max(maxDriveCellLabelChars),
    removed: z.literal(true).optional(),
  })
  .strict();
export type DriveCellAnchor = z.infer<typeof DriveCellAnchor>;

export const maxDriveCellShifts = 50;

export const DriveCellShift = z
  .object({
    sheet: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    axis: z.enum(["rows", "columns"]),
    type: z.enum(["insert", "delete"]),
    start: z.number().int().min(0).max(Math.max(maxSheetRows, maxSheetColumns)),
    count: z.number().int().min(1).max(Math.max(maxSheetRows, maxSheetColumns)),
  })
  .strict();
export type DriveCellShift = z.infer<typeof DriveCellShift>;

export const ShiftCellCommentsBody = z
  .object({ shifts: z.array(DriveCellShift).min(1).max(maxDriveCellShifts) })
  .strict();
export type ShiftCellCommentsBody = z.infer<typeof ShiftCellCommentsBody>;

export const ShiftCellCommentsResult = z.object({ moved: z.number().int().min(0) }).strict();
export type ShiftCellCommentsResult = z.infer<typeof ShiftCellCommentsResult>;

export const DriveCommentKind = z.enum(["comment", "note"]);
export type DriveCommentKind = z.infer<typeof DriveCommentKind>;

export const maxDriveCommentImages = 4;
export const maxDriveCommentImageBytes = 5_000_000;
export const DriveCommentImageType = z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export type DriveCommentImageType = z.infer<typeof DriveCommentImageType>;

export const DriveCommentImageRef = z
  .object({
    sha256: DriveBlobDigest,
    size: z.number().int().positive().max(maxDriveCommentImageBytes),
    mediaType: DriveCommentImageType,
  })
  .strict();
export type DriveCommentImageRef = z.infer<typeof DriveCommentImageRef>;

export const DriveCommentImage = z.object({
  position: z
    .number()
    .int()
    .min(0)
    .max(maxDriveCommentImages - 1),
  mediaType: DriveCommentImageType,
  size: z.number().int().nonnegative(),
});
export type DriveCommentImage = z.infer<typeof DriveCommentImage>;

export const DriveComment = z.object({
  id: DriveId,
  parentId: DriveId.nullable(),
  author: z
    .object({
      id: DriveId,
      name: z.string().max(200).nullable(),
      email: z.string().max(320),
      picture: DrivePersonPicture,
    })
    .nullable(),
  legacyAuthor: z.string().max(200).optional(),
  body: z.string().max(maxDriveCommentChars).nullable(),
  version: z.number().int().nonnegative(),
  anchor: DriveCommentAnchor.nullable(),
  screen: DriveScreenAnchor.nullable().optional(),
  page: DrivePagePassage.nullable().optional(),
  row: DriveRowAnchor.nullable().optional(),
  frame: DriveFrameAnchor.nullable().optional(),
  block: DriveBlockAnchor.nullable().optional(),
  slide: DriveSlideAnchor.nullable().optional(),
  board: DriveBoardAnchor.nullable().optional(),
  cells: DriveCellAnchor.nullable().optional(),
  video: DriveVideoAnchor.nullable().optional(),
  film: DriveFilmAnchor.nullable().optional(),
  pagePiece: DrivePagePiece.nullable().optional(),
  kind: DriveCommentKind.optional(),
  category: z.string().max(maxDriveCommentCategoryLength).nullable().optional(),
  madeBy: z.literal("ai").optional(),
  resolved: z
    .object({ by: z.object({ id: DriveId, name: z.string().max(200).nullable() }), at: z.iso.datetime() })
    .nullable()
    .optional(),
  images: z.array(DriveCommentImage).max(maxDriveCommentImages).optional(),
  mentions: z
    .array(z.object({ id: DriveId, name: z.string().max(320) }))
    .max(maxDriveCommentMentions)
    .optional(),
  edited: z.iso.datetime().optional(),
  createdAt: z.iso.datetime(),
  deleted: z.boolean(),
  mine: z.boolean(),
});
export type DriveComment = z.infer<typeof DriveComment>;

export const DriveCommentList = z.object({
  comments: z.array(DriveComment).max(maxDriveComments),
  canComment: z.boolean(),
});
export type DriveCommentList = z.infer<typeof DriveCommentList>;

export const AddCommentBody = z
  .object({
    body: z.string().trim().max(maxDriveCommentChars),
    parentId: DriveId.nullable().optional(),
    anchor: DriveCommentAnchor.nullable().optional(),
    screen: DriveScreenAnchor.optional(),
    page: DrivePagePassage.optional(),
    row: DriveRowAnchor.optional(),
    frame: DriveFrameAnchor.optional(),
    block: DriveBlockAnchor.optional(),
    slide: DriveSlideAnchor.optional(),
    board: DriveBoardAnchor.optional(),
    cells: DriveCellAnchor.optional(),
    video: DriveVideoAnchor.optional(),
    film: DriveFilmAnchor.optional(),
    pagePiece: DrivePagePiece.optional(),
    kind: DriveCommentKind.optional(),
    category: z.string().trim().min(1).max(maxDriveCommentCategoryLength).optional(),
    mentions: z.array(DriveId).max(maxDriveCommentMentions).optional(),
    images: z.array(DriveCommentImageRef).max(maxDriveCommentImages).optional(),
  })
  .strict()
  .refine((input) => input.body.length > 0 || (input.images?.length ?? 0) > 0);
export type AddCommentBody = z.infer<typeof AddCommentBody>;

export const EditCommentBody = z
  .object({
    body: z.string().trim().min(1).max(maxDriveCommentChars),
    mentions: z.array(DriveId).max(maxDriveCommentMentions).optional(),
  })
  .strict();
export type EditCommentBody = z.infer<typeof EditCommentBody>;

export const ResolveCommentBody = z.object({ reopen: z.boolean().default(false) }).strict();
export type ResolveCommentBody = z.infer<typeof ResolveCommentBody>;

export const maxDrivePendingMentions = 50;

export const driveAgentHandle = "claude";

export const DriveChatHandle = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/);

export const DrivePendingMention = z.object({
  item: z.object({ id: DriveId, title: DriveTitle, kind: DriveItemKind }),
  comment: DriveComment,
  threadId: DriveId,
});
export type DrivePendingMention = z.infer<typeof DrivePendingMention>;

export const DrivePendingMentions = z.object({ mentions: z.array(DrivePendingMention).max(maxDrivePendingMentions) });
export type DrivePendingMentions = z.infer<typeof DrivePendingMentions>;

export const DriveMentionQuery = z.object({ q: z.string().trim().max(100).default("") });

export const DriveMentionablePerson = DriveMe.extend({ picture: DrivePersonPicture });
export type DriveMentionablePerson = z.infer<typeof DriveMentionablePerson>;

export const DriveMentionable = z.object({ people: z.array(DriveMentionablePerson).max(maxDriveMentionResults) });
export type DriveMentionable = z.infer<typeof DriveMentionable>;

export const DriveStatus = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ready"), person: DriveMe }),
  z.object({ state: z.literal("not_connected") }),
  z.object({ state: z.literal("unreachable") }),
  z.object({ state: z.literal("device_revoked") }),
]);
export type DriveStatus = z.infer<typeof DriveStatus>;

export const maxSharedDataValueBytes = maxArtifactDataValueBytes;
export const maxSharedDataBytes = 5 * 1024 * 1024;
export const maxSharedDataKeys = 2_000;

export const SharedDataKey = ArtifactDataKey.refine((key) => key !== "." && key !== "..");
export type SharedDataKey = z.infer<typeof SharedDataKey>;

export const SharedDataValue = ArtifactDataValue;
export type SharedDataValue = z.infer<typeof SharedDataValue>;

export const SharedDataListQuery = z.object({
  prefix: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{0,128}$/)
    .default(""),
});
export type SharedDataListQuery = z.infer<typeof SharedDataListQuery>;

export const PutSharedDataBody = z.object({ value: SharedDataValue }).strict();
export type PutSharedDataBody = z.infer<typeof PutSharedDataBody>;

export const SharedDataAuthor = z.object({ id: DriveId, name: z.string().max(maxDriveReaderNameLength) });

export const SharedDataKeyInfo = z.object({
  key: SharedDataKey,
  size: z.number().int().nonnegative().max(maxSharedDataValueBytes),
  updatedAt: z.iso.datetime(),
  updatedBy: SharedDataAuthor.nullable(),
});
export type SharedDataKeyInfo = z.infer<typeof SharedDataKeyInfo>;

export const SharedDataEntry = SharedDataKeyInfo.extend({ value: SharedDataValue });
export type SharedDataEntry = z.infer<typeof SharedDataEntry>;

export const SharedDataRead = z.object({ entry: SharedDataEntry.nullable() });
export type SharedDataRead = z.infer<typeof SharedDataRead>;

export const SharedDataList = z.object({
  keys: z.array(SharedDataKeyInfo).max(maxSharedDataKeys),
  bytes: z.number().int().nonnegative().max(maxSharedDataBytes),
});
export type SharedDataList = z.infer<typeof SharedDataList>;

export const SharedDataRemoved = z.object({ removed: z.boolean() });
export type SharedDataRemoved = z.infer<typeof SharedDataRemoved>;

export function sharedDataValueBytes(value: SharedDataValue): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}
