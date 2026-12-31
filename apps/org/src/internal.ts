import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { requestTarget } from "@polen/identity";
import { deviceHeaderValue, type DeviceCallVerifier, type ServiceName } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import {
  CompanySkillFileDigest,
  DirectoryQuery,
  OrgAgentCall,
  OrgId,
  OrgMeetingLookup,
  OrgMeetingRequest,
  ServiceNotification,
  type OrgAgentCallAnswer,
} from "@polen/shared";
import { directoryAgents } from "./agents.ts";
import { myCompanyFonts } from "./company-fonts.ts";
import { directoryPage, groupsOf } from "./directory.ts";
import type { ManagedCallDeps } from "./managed-connector-calls.ts";
import { lookUpForMeeting, requestMeeting, type MeetingLookupTurns } from "./meeting-requests.ts";
import { skillFileBytes } from "./skill-files.ts";
import type { Notifier } from "./notifications.ts";
import type { PhoneNotices } from "./phone-notices.ts";

const maxNotificationBytes = 64 * 1024;
const maxMeetingRequestBytes = 4 * 1024;
const maxAgentCallBytes = 8 * 1024;

const notificationSenders: Partial<Record<ServiceNotification["kind"], ServiceName>> = {
  drive_shared: "drive",
  drive_comment: "drive",
  drive_mention: "drive",
  drive_access_requested: "drive",
  device_linked: "gateway",
  computer_notice: "gateway",
};

export function internalRoutes(deps: {
  sql: Sql;
  serviceVerifier: DeviceCallVerifier;
  notifier?: Notifier | null;
  phoneNotices?: PhoneNotices | null;
  connectorCalls?: ManagedCallDeps;
  meetingTurns?: MeetingLookupTurns | null;
}): Hono {
  const app = new Hono();
  app.get("/directory", async (c) => {
    const signed = await deps.serviceVerifier.verify({
      method: "GET",
      target: requestTarget(c.req.url),
      body: "",
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    if (!signed.ok || signed.claims.device.kind !== "service" || signed.claims.device.name !== "drive") {
      return c.json({ error: "signed_out" }, 401);
    }
    const parsed = DirectoryQuery.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    return c.json(await directoryPage(deps.sql, parsed.data.after, parsed.data.limit));
  });
  app.get("/agents", async (c) => {
    const signed = await deps.serviceVerifier.verify({
      method: "GET",
      target: requestTarget(c.req.url),
      body: "",
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    if (!signed.ok || signed.claims.device.kind !== "service" || signed.claims.device.name !== "drive") {
      return c.json({ error: "signed_out" }, 401);
    }
    return c.json(await directoryAgents(deps.sql));
  });
  const signedByDrive = async (c: Context) => {
    const signed = await deps.serviceVerifier.verify({
      method: "GET",
      target: requestTarget(c.req.url),
      body: "",
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    return signed.ok && signed.claims.device.kind === "service" && signed.claims.device.name === "drive";
  };
  const fontsOf = async (personId: string) => {
    const person = await deps.sql.query("SELECT 1 FROM org_people WHERE id = $1 AND active", [personId]);
    if (!person.rows[0]) return [];
    const groups = await groupsOf(deps.sql, personId);
    return myCompanyFonts(
      deps.sql,
      groups.map((group) => group.id),
    );
  };
  app.get("/fonts/:personId", async (c) => {
    if (!(await signedByDrive(c))) return c.json({ error: "signed_out" }, 401);
    const personId = OrgId.safeParse(c.req.param("personId"));
    if (!personId.success) return c.json({ error: "invalid" }, 400);
    return c.json({ fonts: await fontsOf(personId.data) });
  });
  app.get("/fonts/:personId/files/:skillId/:sha256", async (c) => {
    if (!(await signedByDrive(c))) return c.json({ error: "signed_out" }, 401);
    const personId = OrgId.safeParse(c.req.param("personId"));
    const skillId = OrgId.safeParse(c.req.param("skillId"));
    const sha256 = CompanySkillFileDigest.safeParse(c.req.param("sha256"));
    if (!personId.success || !skillId.success || !sha256.success) return c.json({ error: "invalid" }, 400);
    const fonts = await fontsOf(personId.data);
    if (!fonts.some((font) => font.skillId === skillId.data && font.sha256 === sha256.data)) {
      return c.json({ error: "not_found" }, 404);
    }
    const bytes = await skillFileBytes(deps.sql, skillId.data, sha256.data);
    if (!bytes) return c.json({ error: "not_found" }, 404);
    return c.body(new Uint8Array(bytes), 200, {
      "content-type": "application/octet-stream",
      "cache-control": "no-store",
    });
  });
  app.post(
    "/notifications",
    bodyLimit({ maxSize: maxNotificationBytes, onError: (c) => c.json({ error: "invalid" }, 413) }),
    async (c) => {
      const text = await c.req.text();
      const signed = await deps.serviceVerifier.verify({
        method: "POST",
        target: requestTarget(c.req.url),
        body: text,
        header: deviceHeaderValue((name) => c.req.header(name)),
      });
      if (!signed.ok || signed.claims.device.kind !== "service") return c.json({ error: "signed_out" }, 401);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return c.json({ error: "invalid" }, 400);
      }
      const parsed = ServiceNotification.safeParse(json);
      if (!parsed.success) return c.json({ error: "invalid" }, 400);
      if (notificationSenders[parsed.data.kind] !== signed.claims.device.name) {
        return c.json({ error: "forbidden" }, 403);
      }
      deps.phoneNotices?.send(parsed.data);
      if (!deps.notifier || parsed.data.kind === "computer_notice") return c.json({ queued: 0 }, 202);
      return c.json({ queued: await deps.notifier.fromService(parsed.data) }, 202);
    },
  );
  app.post(
    "/agent-calls",
    bodyLimit({ maxSize: maxAgentCallBytes, onError: (c) => c.json({ error: "invalid" }, 413) }),
    async (c) => {
      const text = await c.req.text();
      const signed = await deps.serviceVerifier.verify({
        method: "POST",
        target: requestTarget(c.req.url),
        body: text,
        header: deviceHeaderValue((name) => c.req.header(name)),
      });
      if (!signed.ok || signed.claims.device.kind !== "service" || signed.claims.device.name !== "gateway") {
        return c.json({ error: "signed_out" }, 401);
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return c.json({ error: "invalid" }, 400);
      }
      const parsed = OrgAgentCall.safeParse(json);
      if (!parsed.success) return c.json({ error: "invalid" }, 400);
      const phones = deps.phoneNotices;
      if (parsed.data.do === "stop") {
        await phones?.stopRinging(parsed.data).catch(() => undefined);
        return c.json({ ringing: false } satisfies OrgAgentCallAnswer);
      }
      const ringing = (await phones?.ring(parsed.data).catch(() => false)) ?? false;
      return c.json({ ringing } satisfies OrgAgentCallAnswer);
    },
  );
  app.post(
    "/meetings",
    bodyLimit({ maxSize: maxMeetingRequestBytes, onError: (c) => c.json({ error: "invalid" }, 413) }),
    async (c) => {
      const text = await c.req.text();
      const signed = await deps.serviceVerifier.verify({
        method: "POST",
        target: requestTarget(c.req.url),
        body: text,
        header: deviceHeaderValue((name) => c.req.header(name)),
      });
      if (!signed.ok || signed.claims.device.kind !== "service" || signed.claims.device.name !== "gateway") {
        return c.json({ error: "signed_out" }, 401);
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return c.json({ error: "invalid" }, 400);
      }
      const parsed = OrgMeetingRequest.safeParse(json);
      if (!parsed.success) return c.json({ error: "invalid" }, 400);
      if (!deps.connectorCalls) return c.json({ error: "unavailable" }, 503);
      return c.json(await requestMeeting(deps.connectorCalls, parsed.data));
    },
  );
  app.post(
    "/meetings/lookups",
    bodyLimit({ maxSize: maxMeetingRequestBytes * 2, onError: (c) => c.json({ error: "invalid" }, 413) }),
    async (c) => {
      const text = await c.req.text();
      const signed = await deps.serviceVerifier.verify({
        method: "POST",
        target: requestTarget(c.req.url),
        body: text,
        header: deviceHeaderValue((name) => c.req.header(name)),
      });
      if (!signed.ok || signed.claims.device.kind !== "service" || signed.claims.device.name !== "meetings") {
        return c.json({ error: "signed_out" }, 401);
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        return c.json({ error: "invalid" }, 400);
      }
      const parsed = OrgMeetingLookup.safeParse(json);
      if (!parsed.success) return c.json({ error: "invalid" }, 400);
      if (!deps.connectorCalls || !deps.meetingTurns) return c.json({ error: "unavailable" }, 503);
      const reply = await lookUpForMeeting(deps.connectorCalls, deps.meetingTurns, parsed.data);
      return c.json(reply.body, reply.status);
    },
  );
  return app;
}
