import { z } from "zod";
import {
  MeetingRoomAnswer,
  type MeetingAccessAnswer,
  meetingThreadKey,
  meetingsAudience,
  type ManagedCompanyConnector,
  type ManagedConnectorCallResult,
  type OrgMeetingLookup,
  type OrgMeetingRequest,
  type SlackTurnStatus,
} from "@polen/shared";
import type { OrgCaller } from "./auth.ts";
import { OrgFailure, groupsOf } from "./directory.ts";
import { callManagedConnector, type ManagedCallDeps } from "./managed-connector-calls.ts";
import { listManagedConnectors, reachesManaged } from "./managed-connectors.ts";
import type { GatewaySlackTurns, GatewayTurnAnswer } from "./slack/gateway-turns.ts";

const PersonRow = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  sub: z.string().nullable(),
});
const ToolAnswer = MeetingRoomAnswer.omit({ code: true });

async function personOf(
  deps: ManagedCallDeps,
  email: string,
): Promise<{ caller: OrgCaller; sub: string | null } | null> {
  const found = await deps.sql.query(
    `SELECT id, email, name, sub FROM org_people p
     WHERE lower(email) = $1 AND active AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = p.id)`,
    [email],
  );
  if (!found.rows[0]) return null;
  const person = PersonRow.parse(found.rows[0]);
  return {
    caller: {
      personId: person.id,
      email: person.email.toLowerCase(),
      name: person.name,
      role: "member",
      device: { kind: "service", name: "gateway" },
      agentId: null,
    },
    sub: person.sub,
  };
}

async function callerOf(deps: ManagedCallDeps, email: string): Promise<OrgCaller | null> {
  return (await personOf(deps, email))?.caller ?? null;
}

async function meetingsConnector(deps: ManagedCallDeps, caller: OrgCaller): Promise<ManagedCompanyConnector | null> {
  const groups = (await groupsOf(deps.sql, caller.personId)).map((group) => group.id);
  const connectors = await listManagedConnectors(deps.sql);
  return (
    connectors.find(
      (connector) =>
        connector.identity === "polen" &&
        connector.audienceClaim === meetingsAudience &&
        reachesManaged(connector, groups, null),
    ) ?? null
  );
}

function answerOf(code: string, result: ManagedConnectorCallResult): MeetingRoomAnswer {
  const text = result.result?.content.find((block) => block.type === "text")?.text;
  let spoken: unknown = result.result?.structuredContent;
  if (!spoken && typeof text === "string") {
    try {
      spoken = JSON.parse(text);
    } catch {
      spoken = null;
    }
  }
  const answer = ToolAnswer.safeParse(spoken);
  if (!answer.success) throw new OrgFailure("unavailable", 503);
  return { code, ...answer.data };
}

export async function requestMeeting(
  deps: ManagedCallDeps,
  input: OrgMeetingRequest,
): Promise<MeetingRoomAnswer | MeetingAccessAnswer> {
  const caller = await callerOf(deps, input.person.email);
  const connector = caller ? await meetingsConnector(deps, caller) : null;
  if (input.op === "access") return { allowed: connector !== null };
  const noAccess: MeetingRoomAnswer = { code: input.code, state: "no_access", files: [] };
  if (!caller || !connector) return noAccess;
  const call =
    input.op === "join"
      ? { tool: "join_meeting", arguments: { url: `https://meet.google.com/${input.code}` } }
      : { tool: "meeting_progress", arguments: { code: input.code } };
  try {
    return answerOf(input.code, await callManagedConnector(deps, connector.id, caller, call));
  } catch (error) {
    if (error instanceof OrgFailure && error.status === 403) return noAccess;
    throw error;
  }
}

export type MeetingLookupTurns = Pick<GatewaySlackTurns, "start" | "status" | "stop">;

export type MeetingLookupReply =
  { status: 200 | 201; body: SlackTurnStatus } | { status: 400 | 403 | 404 | 409 | 503; body: { error: string } };

function lookupReply(answer: GatewayTurnAnswer): MeetingLookupReply {
  switch (answer.kind) {
    case "status":
      return { status: answer.created ? 201 : 200, body: answer.status };
    case "starting":
      return { status: 503, body: { error: "computer_starting" } };
    case "busy":
      return { status: 409, body: { error: "busy" } };
    case "no_computer":
      return { status: 404, body: { error: "no_computer" } };
    case "unavailable":
      return { status: 503, body: { error: "unavailable" } };
    case "refused":
      return { status: 400, body: { error: answer.code } };
  }
}

export async function lookUpForMeeting(
  deps: ManagedCallDeps,
  turns: MeetingLookupTurns,
  input: OrgMeetingLookup,
): Promise<MeetingLookupReply> {
  const found = await personOf(deps, input.person.email);
  if (!found || found.sub === null || found.caller.personId !== input.person.sub)
    return { status: 403, body: { error: "no_access" } };
  if (!(await meetingsConnector(deps, found.caller))) return { status: 403, body: { error: "no_access" } };
  const person = { sub: found.sub, email: found.caller.email };
  if (input.op === "start") {
    return lookupReply(
      await turns.start(person, {
        requestId: input.requestId,
        threadKey: meetingThreadKey(input.meeting),
        place: "meeting",
        text: input.text,
        title: input.title,
        thread: [],
      }),
    );
  }
  return lookupReply(
    input.op === "status" ? await turns.status(person, input.requestId) : await turns.stop(person, input.requestId),
  );
}
