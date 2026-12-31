import { z } from "zod";
import { DriveId } from "./drive.ts";

export const driveMeetingSavePath = "/drive/internal/meetings/save";
export const driveMeetingListPath = "/drive/internal/meetings/list";
export const maxMeetingDocumentChars = 200_000;
export const maxMeetingFilesListed = 50;

export const MeetingOwnerEmail = z.string().trim().toLowerCase().email().max(320);

export const MeetingId = z.string().regex(/^[A-Za-z0-9_-]{8,40}$/);

export const DriveMeetingFile = z.object({
  id: DriveId,
  meeting: MeetingId,
  file: z.number().int(),
  title: z.string(),
  kind: z.string(),
  version: z.number().int(),
  link: z.string(),
  savedAt: z.string(),
});
export type DriveMeetingFile = z.infer<typeof DriveMeetingFile>;

export const DriveMeetingListRequest = z
  .object({ ownerEmail: MeetingOwnerEmail, meeting: MeetingId.nullable().default(null) })
  .strict();
export type DriveMeetingListRequest = z.infer<typeof DriveMeetingListRequest>;
