import { z } from "zod";
import { MeetingId } from "./drive-meetings.ts";
import { SlackRequestId } from "./slack-turns.ts";

export const gatewayMeetingsPath = "/gateway/meetings";
export const orgMeetingRequestPath = "/org/internal/meetings";
export const orgMeetingLookupPath = "/org/internal/meetings/lookups";
export const maxMeetingLookupChars = 2000;
export const meetingsAudience = "meetings";

export const MeetingRoomCode = z.string().regex(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
export type MeetingRoomCode = z.infer<typeof MeetingRoomCode>;

export const MeetingRequestBody = z.object({ code: MeetingRoomCode }).strict();

export const MeetingRoomFile = z.object({ title: z.string(), kind: z.string(), link: z.string() });

export const MeetingRoomAnswer = z.object({
  code: MeetingRoomCode,
  state: z.enum(["none", "joining", "waiting_room", "inside", "left", "refused", "no_access"]),
  reason: z.string().max(60).optional(),
  files: z.array(MeetingRoomFile).max(50),
});
export type MeetingRoomAnswer = z.infer<typeof MeetingRoomAnswer>;

export const MeetingAccessAnswer = z.object({ allowed: z.boolean() });
export type MeetingAccessAnswer = z.infer<typeof MeetingAccessAnswer>;

export type MeetingButtonAnswer =
  | { state: "starting" | "waiting" | "inside"; reason: null }
  | { state: "left"; reason: "ended" }
  | { state: "failed"; reason: "denied" | "not_admitted" | "invalid_code" | "unavailable" };

const MeetingRequestPerson = z.object({
  sub: z.string().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
});

export const OrgMeetingRequest = z.discriminatedUnion("op", [
  z.object({ person: MeetingRequestPerson, op: z.literal("access") }).strict(),
  z.object({ person: MeetingRequestPerson, op: z.enum(["join", "state"]), code: MeetingRoomCode }).strict(),
]);
export type OrgMeetingRequest = z.infer<typeof OrgMeetingRequest>;

export const OrgMeetingLookup = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("start"),
      person: MeetingRequestPerson,
      meeting: MeetingId,
      code: MeetingRoomCode,
      requestId: SlackRequestId,
      title: z.string().trim().min(1).max(120),
      text: z.string().trim().min(1).max(maxMeetingLookupChars),
    })
    .strict(),
  z.object({ op: z.enum(["status", "stop"]), person: MeetingRequestPerson, requestId: SlackRequestId }).strict(),
]);
export type OrgMeetingLookup = z.infer<typeof OrgMeetingLookup>;

export function meetingThreadKey(meeting: string): string {
  return `meeting:${meeting}`;
}
