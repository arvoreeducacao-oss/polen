import type { IncomingMessage, ServerResponse } from "node:http";
import type { PersonState, PersonStore } from "./push/store.ts";
import { changeAccess, SessionId, withoutAnyAccess, withoutSession, type ForgetAccess } from "./sessions.ts";
import { hasRequestMarker } from "@polen/shared";

export const sessionsPath = "/gateway/sessions";
export const signOutEverywherePath = `${sessionsPath}/sign-out-everywhere`;

type CurrentSession = { sid: string; computer: string };

export function createSessionRoutes(options: {
  publicOrigin: string;
  store: PersonStore;
  sessionOf: (request: IncomingMessage) => Promise<CurrentSession | null>;
  forgetAccess: ForgetAccess;
  clearedCookies: () => string[];
  json: (response: ServerResponse, status: number, body: unknown, headers?: Record<string, string | string[]>) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json } = options;
  const fromBrowser = (request: IncomingMessage) =>
    request.headers.origin === options.publicOrigin && hasRequestMarker((name) => request.headers[name]);

  const change = async (computer: string, edit: (state: PersonState) => PersonState) =>
    (await changeAccess(options.store, computer, edit, options.forgetAccess)).after;

  return async (request, response, url) => {
    if (url.pathname !== sessionsPath && !url.pathname.startsWith(`${sessionsPath}/`)) return false;
    const current = await options.sessionOf(request);
    if (!current) {
      json(response, 401, { error: "signed_out" });
      return true;
    }
    if (url.pathname === sessionsPath && request.method === "GET") {
      const state = await options.store.read(current.computer);
      json(response, 200, {
        sessions: state.sessions.map((session) => ({
          id: session.id,
          agent: session.agent,
          os: session.os,
          mobile: session.mobile,
          createdAt: session.createdAt,
          lastSeenAt: session.lastSeenAt,
          current: session.id === current.sid,
          notifications: state.subscriptions.some((subscription) => subscription.sessionId === session.id),
        })),
      });
      return true;
    }
    if (!fromBrowser(request)) {
      json(response, 403, { error: "forbidden" });
      return true;
    }
    if (url.pathname === signOutEverywherePath && request.method === "POST") {
      await change(current.computer, withoutAnyAccess);
      json(response, 200, { ok: true }, { "set-cookie": options.clearedCookies() });
      return true;
    }
    const id = SessionId.safeParse(url.pathname.slice(sessionsPath.length + 1));
    if (request.method === "DELETE" && id.success) {
      const after = await change(current.computer, (state) => withoutSession(state, id.data));
      const ownSession = id.data === current.sid;
      json(
        response,
        200,
        { ok: true, sessions: after.sessions.length },
        ownSession ? { "set-cookie": options.clearedCookies() } : {},
      );
      return true;
    }
    json(response, 404, { error: "not_found" });
    return true;
  };
}
