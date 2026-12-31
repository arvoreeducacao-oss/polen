import type { IncomingMessage, ServerResponse } from "node:http";
import { ComputerName } from "@polen/identity";
import type { Computers } from "./computers.ts";
import type { PersonStore } from "./push/store.ts";
import type { ServiceCallVerifier } from "./service-calls.ts";

export const principalsPath = "/gateway/internal/principals/";

export function createPrincipalsRoute(options: {
  verify: ServiceCallVerifier | null;
  computers: Computers;
  store: PersonStore;
  json: (response: ServerResponse, status: number, body: unknown) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json, verify } = options;

  return async (request, response, url) => {
    if (!url.pathname.startsWith(principalsPath)) return false;
    if (!verify) {
      json(response, 404, { error: "not_found" });
      return true;
    }
    if (request.method !== "GET") {
      json(response, 405, { error: "method_not_allowed" });
      return true;
    }
    if (!(await verify(request, ""))) {
      json(response, 401, { error: "unsigned" });
      return true;
    }
    const [kind, id, deviceId, ...rest] = url.pathname.slice(principalsPath.length).split("/");
    const computer = ComputerName.safeParse(id);
    if (kind === "device" && computer.success && deviceId && rest.length === 0) {
      let state;
      try {
        state = await options.store.read(computer.data);
      } catch {
        json(response, 503, { error: "unavailable" });
        return true;
      }
      const device = state.devices.find((item) => item.id === deviceId);
      if (state.blocked || !device?.publicKey || options.computers.nameFor(device.person) !== computer.data) {
        json(response, 404, { error: "not_found" });
        return true;
      }
      json(response, 200, {
        kind: "device",
        id: device.id,
        computer: computer.data,
        owner: { sub: device.person.sub, email: device.person.email, name: device.person.name },
        publicKey: device.publicKey,
        revokedAt: null,
      });
      return true;
    }
    if (kind !== "computer" || deviceId !== undefined || !computer.success) {
      json(response, 404, { error: "not_found" });
      return true;
    }
    let owner;
    try {
      const state = await options.store.read(computer.data);
      const known = state.blocked ? null : await options.computers.ownerOf(computer.data);
      owner = known && state.picture !== undefined ? { ...known, picture: state.picture } : known;
    } catch {
      json(response, 503, { error: "unavailable" });
      return true;
    }
    if (!owner) {
      json(response, 404, { error: "not_found" });
      return true;
    }
    json(response, 200, { kind: "computer", id: computer.data, owner, publicKey: null, revokedAt: null });
    return true;
  };
}
