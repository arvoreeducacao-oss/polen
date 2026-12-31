import type { Person } from "@polen/identity";
import { CookieSigner } from "../cookies.ts";
import type { PersonStore } from "../push/store.ts";
import { addSession, describeAgent, newSessionId } from "../sessions.ts";

export const iphoneAgent =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

export async function signedInCookie(options: {
  people: PersonStore;
  sessionKey: Buffer;
  person: Person;
  computer: string;
  userAgent?: string;
}): Promise<{ cookie: string; sid: string }> {
  const sid = newSessionId();
  const moment = new Date().toISOString();
  await options.people.update(options.computer, (state) =>
    addSession(state, { id: sid, createdAt: moment, lastSeenAt: moment, ...describeAgent(options.userAgent) }),
  );
  const sealed = new CookieSigner(options.sessionKey).seal("session", { person: options.person, sid }, 3600);
  return { cookie: `__Host-polen_session=${sealed}`, sid };
}
