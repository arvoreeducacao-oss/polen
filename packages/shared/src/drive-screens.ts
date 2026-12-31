import { z } from "zod";
import {
  DriveBlobRef,
  DriveId,
  DriveItem,
  DriveItemStatus,
  DriveStatusLabel,
  DriveTitle,
  DriveVersionMadeBy,
} from "./drive.ts";

export const maxScreenHtmlChars = 900_000;
export const maxScreensHeadChars = 200_000;
export const maxScreenNameLength = 200;
export const maxScreenRouteLength = 500;
export const maxScreenSections = 200;
export const maxScreensPerFile = 5_000;
export const maxScreenVersionList = 1_000;
export const maxScreenReasonLength = 280;
export const maxScreenSide = 20_000;
export const defaultScreenSize = { width: 1280, height: 800 } as const;

export const ScreenKey = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9][a-z0-9-]*$/);
export type ScreenKey = z.infer<typeof ScreenKey>;

export const SectionKey = ScreenKey;
export type SectionKey = z.infer<typeof SectionKey>;

export const ScreenName = z.string().trim().min(1).max(maxScreenNameLength);
export const ScreenRoute = z.string().trim().max(maxScreenRouteLength);
export const ScreenSide = z.number().int().positive().max(maxScreenSide);
export const ScreenReason = z.string().trim().min(1).max(maxScreenReasonLength);
export const ScreenPartPins = z.record(ScreenKey, z.number().int().positive());

export function screenKeyOf(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120)
    .replace(/-+$/g, "");
}

export const ScreenSection = z.object({ key: SectionKey, name: ScreenName }).strict();
export type ScreenSection = z.infer<typeof ScreenSection>;

export const ScreenPerson = z.object({ id: DriveId, name: z.string().max(320) }).nullable();
export type ScreenPerson = z.infer<typeof ScreenPerson>;

export const ScreenArchive = z.object({
  by: ScreenPerson,
  at: z.iso.datetime(),
  reason: z.string().max(maxScreenReasonLength).nullable(),
  replacedBy: ScreenKey.nullable(),
});
export type ScreenArchive = z.infer<typeof ScreenArchive>;

export const ScreenVersionSummary = z.object({
  number: z.number().int().positive(),
  proposalId: DriveId.nullable(),
  width: ScreenSide,
  height: ScreenSide,
  parts: ScreenPartPins,
  hasShot: z.boolean(),
  author: ScreenPerson,
  madeBy: DriveVersionMadeBy,
  createdAt: z.iso.datetime(),
});
export type ScreenVersionSummary = z.infer<typeof ScreenVersionSummary>;

export const ScreenSummary = z.object({
  proposalVersion: z.number().int().positive().nullable().optional(),
  approvedInProposal: z.number().int().positive().nullable().optional(),
  key: ScreenKey,
  number: z.number().int().positive(),
  name: ScreenName,
  section: SectionKey,
  route: ScreenRoute.nullable(),
  variantOf: ScreenKey.nullable(),
  replaces: ScreenKey.nullable(),
  officialVersion: z.number().int().positive().nullable(),
  latestVersion: z.number().int().positive(),
  bornIn: DriveId.nullable(),
  archived: ScreenArchive.nullable(),
  updatedAt: z.iso.datetime(),
});
export type ScreenSummary = z.infer<typeof ScreenSummary>;

export const ScreenDetail = ScreenSummary.extend({
  versions: z.array(ScreenVersionSummary).max(maxScreenVersionList),
});
export type ScreenDetail = z.infer<typeof ScreenDetail>;

export const maxScreenProposals = 2_000;

export const ScreenProposalSummary = z.object({
  id: DriveId,
  key: ScreenKey,
  title: DriveTitle,
  status: DriveItemStatus,
  statusLabel: DriveStatusLabel,
  createdBy: ScreenPerson,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  screens: z.number().int().nonnegative(),
  approved: z.number().int().nonnegative(),
});
export type ScreenProposalSummary = z.infer<typeof ScreenProposalSummary>;

export const ScreenProposalList = z.object({ proposals: z.array(ScreenProposalSummary).max(maxScreenProposals) });
export type ScreenProposalList = z.infer<typeof ScreenProposalList>;

export const ScreensFile = z.object({
  item: DriveItem,
  fileId: DriveId,
  proposal: ScreenProposalSummary.nullable(),
  openProposals: z.array(ScreenProposalSummary).max(maxScreenProposals),
  headHtml: z.string().max(maxScreensHeadChars),
  sections: z.array(ScreenSection.extend({ screens: z.array(ScreenKey) })).max(maxScreenSections),
  screens: z.array(ScreenSummary).max(maxScreensPerFile),
  canDraw: z.boolean(),
});
export type ScreensFile = z.infer<typeof ScreensFile>;

export const CreateScreensFileBody = z
  .object({
    title: DriveTitle,
    parentId: DriveId.nullable(),
    headHtml: z.string().max(maxScreensHeadChars).optional(),
    copyFrom: DriveId.optional(),
  })
  .strict();
export type CreateScreensFileBody = z.infer<typeof CreateScreensFileBody>;

export const ScreensHeadBody = z.object({ headHtml: z.string().max(maxScreensHeadChars) }).strict();

export const ScreenVersionInput = z
  .object({
    html: z.string().min(1).max(maxScreenHtmlChars),
    width: ScreenSide.optional(),
    height: ScreenSide.optional(),
    parts: ScreenPartPins.optional(),
    shot: DriveBlobRef.optional(),
    madeBy: DriveVersionMadeBy.optional(),
    amend: z.boolean().optional(),
  })
  .strict();
export type ScreenVersionInput = z.infer<typeof ScreenVersionInput>;

export const CreateScreenBody = ScreenVersionInput.extend({
  key: ScreenKey.optional(),
  name: ScreenName,
  section: ScreenName,
  route: ScreenRoute.optional(),
  variantOf: ScreenKey.optional(),
  replaces: ScreenKey.optional(),
  after: z.union([ScreenKey, z.literal("start")]).optional(),
}).strict();
export type CreateScreenBody = z.infer<typeof CreateScreenBody>;

export const UpdateScreenBody = z
  .object({
    name: ScreenName.optional(),
    route: ScreenRoute.nullable().optional(),
    replaces: ScreenKey.nullable().optional(),
  })
  .strict();
export type UpdateScreenBody = z.infer<typeof UpdateScreenBody>;

export const SetOfficialBody = z
  .object({ version: z.number().int().positive(), reason: ScreenReason.optional() })
  .strict();
export type SetOfficialBody = z.infer<typeof SetOfficialBody>;

export const ArchiveScreenBody = z.object({ reason: ScreenReason.optional() }).strict();

export const ArrangeScreensBody = z
  .object({
    sections: z
      .array(
        z
          .object({
            key: SectionKey.optional(),
            name: ScreenName,
            screens: z.array(ScreenKey).max(maxScreensPerFile),
          })
          .strict(),
      )
      .min(1)
      .max(maxScreenSections),
  })
  .strict();
export type ArrangeScreensBody = z.infer<typeof ArrangeScreensBody>;

export const CreateProposalBody = z.object({ title: DriveTitle, key: ScreenKey.optional() }).strict();
export type CreateProposalBody = z.infer<typeof CreateProposalBody>;

export const ApproveProposalBody = z.object({ screen: ScreenKey.optional(), reason: ScreenReason.optional() }).strict();
export type ApproveProposalBody = z.infer<typeof ApproveProposalBody>;

export const ArchiveProposalBody = z.object({ reason: ScreenReason.optional() }).strict();

export const maxScreenPartChars = 300_000;
export const maxScreenParts = 500;
export const maxScreenLinks = 5_000;
export const maxScreenStickies = 2_000;
export const maxScreenStickyChars = 2_000;
export const screenStickyColors = ["yellow", "pink", "green", "blue"] as const;

export const ScreenPartVersion = z.object({
  number: z.number().int().positive(),
  note: z.string().max(500).nullable(),
  author: ScreenPerson,
  createdAt: z.iso.datetime(),
});
export type ScreenPartVersion = z.infer<typeof ScreenPartVersion>;

export const ScreenPartSummary = z.object({
  name: ScreenKey,
  latest: z.number().int().positive(),
  updatedAt: z.iso.datetime(),
});
export type ScreenPartSummary = z.infer<typeof ScreenPartSummary>;

export const ScreenPartList = z.object({ parts: z.array(ScreenPartSummary).max(maxScreenParts) });
export type ScreenPartList = z.infer<typeof ScreenPartList>;

export const ScreenPartDetail = z.object({
  name: ScreenKey,
  version: z.number().int().positive(),
  html: z.string().max(maxScreenPartChars),
  versions: z.array(ScreenPartVersion).max(maxScreenVersionList),
});
export type ScreenPartDetail = z.infer<typeof ScreenPartDetail>;

export const WritePartBody = z
  .object({ html: z.string().min(1).max(maxScreenPartChars), note: z.string().trim().min(1).max(500).optional() })
  .strict();
export type WritePartBody = z.infer<typeof WritePartBody>;

export const maxScreenHtmlBlobBytes = 24 * 1024 * 1024;

export const ScreenHtmlBlob = z
  .object({ sha256: z.string().regex(/^[a-f0-9]{64}$/), size: z.number().int().positive().max(maxScreenHtmlBlobBytes) })
  .strict();
export type ScreenHtmlBlob = z.infer<typeof ScreenHtmlBlob>;

const oneHtml = (input: { html?: string | undefined; htmlBlob?: ScreenHtmlBlob | undefined }) =>
  (input.html === undefined) !== (input.htmlBlob === undefined);

export const ScreenVersionRequest = ScreenVersionInput.extend({
  html: z.string().min(1).max(maxScreenHtmlChars).optional(),
  htmlBlob: ScreenHtmlBlob.optional(),
})
  .strict()
  .refine(oneHtml);
export type ScreenVersionRequest = z.infer<typeof ScreenVersionRequest>;

export const CreateScreenRequest = CreateScreenBody.extend({
  html: z.string().min(1).max(maxScreenHtmlChars).optional(),
  htmlBlob: ScreenHtmlBlob.optional(),
})
  .strict()
  .refine(oneHtml);
export type CreateScreenRequest = z.infer<typeof CreateScreenRequest>;

export const WritePartRequest = WritePartBody.extend({
  html: z.string().min(1).max(maxScreenPartChars).optional(),
  htmlBlob: ScreenHtmlBlob.optional(),
})
  .strict()
  .refine(oneHtml);
export type WritePartRequest = z.infer<typeof WritePartRequest>;

export const ScreenLink = z.object({
  from: ScreenKey,
  el: z.string().max(120).nullable(),
  to: ScreenKey,
  label: z.string().max(200).nullable(),
});
export type ScreenLink = z.infer<typeof ScreenLink>;

export const ScreenLinkList = z.object({ links: z.array(ScreenLink).max(maxScreenLinks) });
export type ScreenLinkList = z.infer<typeof ScreenLinkList>;

export const LinkScreensBody = z
  .object({
    from: ScreenKey,
    to: ScreenKey,
    el: z.string().trim().min(1).max(120).optional(),
    label: z.string().trim().min(1).max(200).optional(),
    remove: z.boolean().optional(),
  })
  .strict();
export type LinkScreensBody = z.infer<typeof LinkScreensBody>;

export const ScreenStickyColor = z.enum(screenStickyColors);

export const ScreenSticky = z.object({
  id: DriveId,
  text: z.string().max(maxScreenStickyChars),
  color: ScreenStickyColor,
  section: SectionKey.nullable(),
  x: z.number().int(),
  y: z.number().int(),
  createdBy: ScreenPerson,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().nullable(),
});
export type ScreenSticky = z.infer<typeof ScreenSticky>;

export const ScreenStickyList = z.object({ stickies: z.array(ScreenSticky).max(maxScreenStickies) });
export type ScreenStickyList = z.infer<typeof ScreenStickyList>;

export const WriteStickyBody = z
  .object({
    text: z.string().trim().min(1).max(maxScreenStickyChars),
    color: ScreenStickyColor.default("yellow"),
    section: SectionKey.nullable().optional(),
    x: z.number().int().min(-1_000_000).max(1_000_000),
    y: z.number().int().min(-1_000_000).max(1_000_000),
  })
  .strict();
export type WriteStickyBody = z.infer<typeof WriteStickyBody>;

export const UpdateStickyBody = WriteStickyBody.partial().strict();
export type UpdateStickyBody = z.infer<typeof UpdateStickyBody>;

const partTag = /<sb-part\b([^>]*?)\s*(?:\/>|>\s*<\/sb-part>)/g;
const partName = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

export function screenPartNames(html: string): string[] {
  const names = new Set<string>();
  for (const match of html.matchAll(partTag)) {
    const found = partName.exec(match[1] ?? "");
    const key = screenKeyOf(found?.[1] ?? found?.[2] ?? "");
    if (key) names.add(key);
  }
  return [...names];
}

const screenMentionPattern = /(^|[^\w@])@([a-z][\w-]*)/gi;

export function screenPersonHandle(email: string): string {
  const local = (email.split("@")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+/, "");
  return local || "person";
}

export function screenMentionHandles(text: string): string[] {
  return [...new Set([...text.matchAll(screenMentionPattern)].map((match) => (match[2] ?? "").toLowerCase()))];
}
