import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Person } from "@polen/identity";
import { computerRequestReader, parseJson, readBody } from "../internal.ts";
import { PushMessage, type PushSender } from "./sender.ts";
import { PushSubscription, addSubscription, removeSubscriptions, type PersonStore } from "./store.ts";
import { hasRequestMarker } from "@polen/shared";

export { bodyDigest } from "../internal.ts";
export { computerHeader } from "@polen/identity";

export const pushPath = "/gateway/push";
export const subscriptionsPath = "/gateway/push/subscriptions";
export const notifyPath = "/gateway/internal/notify";

const Unsubscribe = z.object({ endpoint: z.string().max(2048) });

export function createPushRoutes(options: {
  publicOrigin: string;
  store: PersonStore;
  sender: PushSender | null;
  identityMasterKey: Buffer;
  personOf: (request: IncomingMessage) => Promise<Person | null>;
  sessionIdOf?: (request: IncomingMessage) => Promise<string | null>;
  nameFor: (person: Person) => string;
  json: (response: ServerResponse, status: number, body: unknown) => void;
  onMessage?: (computer: string, message: PushMessage) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json } = options;
  const readSigned = computerRequestReader(options.identityMasterKey);

  const fromBrowser = (request: IncomingMessage) =>
    request.headers.origin === options.publicOrigin && hasRequestMarker((name) => request.headers[name]);

  const deliver = async (computer: string, message: PushMessage): Promise<number> => {
    const sender = options.sender;
    if (!sender) return 0;
    const { subscriptions } = await options.store.read(computer);
    const outcomes = await Promise.all(subscriptions.map((subscription) => sender.send(subscription, message)));
    const gone = subscriptions.filter((_, index) => outcomes[index] === "gone").map((item) => item.endpoint);
    if (gone.length > 0) await options.store.update(computer, (state) => removeSubscriptions(state, gone));
    return outcomes.filter((outcome) => outcome === "sent").length;
  };

  const notify = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const signed = await readSigned(request, url);
    if (!signed.ok) return json(response, signed.status, { error: signed.error });
    const message = parseJson(signed.body, PushMessage);
    if (!message) return json(response, 400, { error: "invalid_body" });
    options.onMessage?.(signed.computer, message);
    json(response, 202, { sent: await deliver(signed.computer, message) });
  };

  return async (request, response, url) => {
    if (url.pathname === notifyPath && request.method === "POST") {
      await notify(request, response, url);
      return true;
    }
    if (url.pathname !== pushPath && url.pathname !== subscriptionsPath) return false;
    const person = await options.personOf(request);
    if (!person) {
      json(response, 401, { error: "signed_out" });
      return true;
    }
    if (!options.sender) {
      json(response, 404, { error: "push_off" });
      return true;
    }
    if (url.pathname === pushPath && request.method === "GET") {
      json(response, 200, { publicKey: options.sender.publicKey });
      return true;
    }
    if (url.pathname !== subscriptionsPath || !fromBrowser(request)) {
      json(response, url.pathname === subscriptionsPath ? 403 : 404, { error: "forbidden" });
      return true;
    }
    const computer = options.nameFor(person);
    if (request.method === "POST") {
      const subscription = parseJson(await readBody(request), PushSubscription);
      if (!subscription) {
        json(response, 400, { error: "invalid_subscription" });
        return true;
      }
      const sessionId = (await options.sessionIdOf?.(request)) ?? null;
      await options.store.update(computer, (state) =>
        addSubscription(state, sessionId ? { ...subscription, sessionId } : subscription),
      );
      json(response, 201, { ok: true });
      return true;
    }
    if (request.method === "DELETE") {
      const body = parseJson(await readBody(request), Unsubscribe);
      if (!body) {
        json(response, 400, { error: "invalid_body" });
        return true;
      }
      await options.store.update(computer, (state) => removeSubscriptions(state, [body.endpoint]));
      json(response, 200, { ok: true });
      return true;
    }
    json(response, 405, { error: "method_not_allowed" });
    return true;
  };
}
