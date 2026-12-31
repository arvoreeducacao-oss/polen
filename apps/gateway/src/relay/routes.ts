import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Person } from "@polen/identity";
import type { Computers } from "../computers.ts";
import type { DeviceNotifier } from "../device-notices.ts";
import type { PersonState, PersonStore } from "../push/store.ts";
import { DeviceName, deviceLimit, deviceMatches, newDevice, readDeviceToken, type Device } from "./devices.ts";
import { hasRequestMarker } from "@polen/shared";

export const devicesPath = "/gateway/relay/devices";
export const wakePath = "/gateway/relay/wake";
export const relayConnectPath = "/gateway/relay/connect";
export const relayEnginePath = "/api/relay/desktop";

const NewDevice = z.object({ name: DeviceName });

function readJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > 4096) {
        request.destroy();
        resolve(null);
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(null);
      }
    });
    request.on("error", () => resolve(null));
  });
}

export type DeviceSession = { computer: string; device: Device };

const seenEveryMs = 60 * 60_000;

export function createRelay(options: {
  publicOrigin: string;
  store: PersonStore;
  computers: Computers;
  personOf: (request: IncomingMessage) => Promise<Person | null>;
  json: (response: ServerResponse, status: number, body: unknown) => void;
  disconnect?: (deviceId: string) => void;
  forgetAccess?: (computer: string, before: PersonState, after: PersonState) => void;
  notifyDevice?: DeviceNotifier;
  now?: () => Date;
}) {
  const now = options.now ?? (() => new Date());
  const { json } = options;

  const deviceOf = async (request: IncomingMessage): Promise<DeviceSession | null> => {
    const token = readDeviceToken(request.headers.authorization);
    if (!token) return null;
    const state = await options.store.read(token.computer);
    const device = state.devices.find((item) => item.id === token.id);
    if (!device || !deviceMatches(device, token.secret)) return null;
    if (options.computers.nameFor(device.person) !== token.computer) return null;
    rememberSeen(token.computer, device);
    return { computer: token.computer, device };
  };

  const rememberSeen = (computer: string, device: Device) => {
    const at = now();
    const seenAt = Date.parse(device.lastSeenAt ?? "");
    if (!Number.isNaN(seenAt) && at.getTime() - seenAt < seenEveryMs) return;
    void options.store
      .update(computer, (current) => ({
        ...current,
        devices: current.devices.map((item) =>
          item.id === device.id ? { ...item, lastSeenAt: at.toISOString() } : item,
        ),
      }))
      .catch(() => undefined);
  };

  const fromBrowser = (request: IncomingMessage) =>
    request.headers.origin === options.publicOrigin && hasRequestMarker((name) => request.headers[name]);

  const route = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname === wakePath && request.method === "POST") {
      const session = await deviceOf(request);
      if (!session) {
        json(response, 401, { error: "unknown_device" });
        return true;
      }
      const opened = await options.computers.open(session.device.person);
      json(response, opened.state === "failed" ? 502 : 202, { state: opened.state });
      return true;
    }
    if (url.pathname !== devicesPath && !url.pathname.startsWith(`${devicesPath}/`)) return false;
    const person = await options.personOf(request);
    if (!person) {
      json(response, 401, { error: "signed_out" });
      return true;
    }
    const computer = options.computers.nameFor(person);
    if (url.pathname === devicesPath && request.method === "GET") {
      const { devices } = await options.store.read(computer);
      json(response, 200, { devices: devices.map(({ id, name, createdAt }) => ({ id, name, createdAt })) });
      return true;
    }
    if (!fromBrowser(request)) {
      json(response, 403, { error: "forbidden" });
      return true;
    }
    if (url.pathname === devicesPath && request.method === "POST") {
      const body = NewDevice.safeParse(await readJson(request));
      if (!body.success) {
        json(response, 400, { error: "invalid_name" });
        return true;
      }
      const created = newDevice({ computer, name: body.data.name, person, now: now() });
      const state = await options.store.read(computer);
      if (state.devices.length >= deviceLimit) {
        json(response, 409, { error: "too_many_devices" });
        return true;
      }
      await options.store.update(computer, (current) => ({
        ...current,
        devices: [...current.devices, created.device],
      }));
      options.notifyDevice?.({
        email: person.email,
        device: { id: `desktop:${created.device.id}`, kind: "desktop", name: created.device.name },
        at: now(),
      });
      json(response, 201, {
        device: { id: created.device.id, name: created.device.name, createdAt: created.device.createdAt },
        token: created.token,
      });
      return true;
    }
    const id = url.pathname.slice(devicesPath.length + 1);
    if (request.method === "DELETE" && /^dev_[a-z0-9]{16}$/.test(id)) {
      const seen: { before: PersonState | null } = { before: null };
      const after = await options.store.update(computer, (current) => {
        seen.before = current;
        return {
          ...current,
          devices: current.devices.filter((device) => device.id !== id),
          sessions: current.sessions.filter((session) => session.device !== id),
          windowTickets: current.windowTickets.filter((ticket) => ticket.device !== id),
        };
      });
      if (seen.before) options.forgetAccess?.(computer, seen.before, after);
      options.disconnect?.(id);
      json(response, 200, { ok: true });
      return true;
    }
    json(response, 404, { error: "not_found" });
    return true;
  };

  return { route, deviceOf };
}
