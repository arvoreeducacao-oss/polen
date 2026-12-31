import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ComputerName } from "@polen/identity";
import { gatewayDevicesPath, type GatewayDevice, type GatewayDevicePage } from "@polen/shared";
import type { ComputerListing, Computers } from "./computers.ts";
import { emptyPersonState, type PersonState, type PersonStore } from "./push/store.ts";
import type { ServiceCallVerifier } from "./service-calls.ts";
import { changeAccess, SessionId, withoutSession, type ForgetAccess } from "./sessions.ts";

export const devicesPageSize = 50;

export function subscriptionId(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex").slice(0, 24);
}

function devicesOf(listing: ComputerListing, state: PersonState): GatewayDevice[] {
  const computer: GatewayDevice = {
    id: `computer:${listing.name}`,
    kind: "computer",
    name: listing.name,
    owner: listing.owner,
    createdAt: null,
    lastSeenAt: listing.lastActiveAt,
    notifications: false,
  };
  const desktops = state.devices
    .filter((device) => device.person.email.toLowerCase() === listing.owner.email.toLowerCase())
    .map((device): GatewayDevice => ({
      id: `desktop:${listing.name}:${device.id}`,
      kind: "desktop",
      name: device.name,
      owner: listing.owner,
      createdAt: device.createdAt,
      lastSeenAt: device.lastSeenAt ?? null,
      notifications: false,
    }));
  const sessionIds = new Set(state.sessions.map((session) => session.id));
  const browsers = state.sessions.map((session): GatewayDevice => {
    const notifications = state.subscriptions.some((subscription) => subscription.sessionId === session.id);
    return {
      id: `session:${listing.name}:${session.id}`,
      kind: session.mobile ? "phone" : "desktop",
      name: session.agent,
      owner: listing.owner,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
      notifications,
      os: session.os,
      client: session.os === "iOS" && notifications ? "web_app" : "browser",
    };
  });
  const phones = state.subscriptions
    .filter((subscription) => !subscription.sessionId || !sessionIds.has(subscription.sessionId))
    .map((subscription): GatewayDevice => ({
      id: `phone:${listing.name}:${subscriptionId(subscription.endpoint)}`,
      kind: "phone",
      name: "",
      owner: listing.owner,
      createdAt: null,
      lastSeenAt: null,
      notifications: true,
    }));
  return [computer, ...desktops, ...browsers, ...phones];
}

type Target =
  | { kind: "computer"; computer: string }
  | { kind: "desktop"; computer: string; id: string }
  | { kind: "phone"; computer: string; id: string }
  | { kind: "session"; computer: string; id: string };

function decoded(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function readTarget(raw: string): Target | null {
  const [kind, name, id, ...rest] = (decoded(raw) ?? "").split(":");
  const computer = ComputerName.safeParse(name);
  if (!computer.success || rest.length > 0) return null;
  if (kind === "computer" && id === undefined) return { kind, computer: computer.data };
  if (kind === "desktop" && id && /^dev_[a-z0-9]{16}$/.test(id)) return { kind, computer: computer.data, id };
  if (kind === "phone" && id && /^[a-f0-9]{24}$/.test(id)) return { kind, computer: computer.data, id };
  if (kind === "session" && id && SessionId.safeParse(id).success) return { kind, computer: computer.data, id };
  return null;
}

type RemovableTarget = Exclude<Target, { kind: "computer" }>;

function hasTarget(state: PersonState, target: RemovableTarget): boolean {
  if (target.kind === "desktop") return state.devices.some((device) => device.id === target.id);
  if (target.kind === "session") return state.sessions.some((session) => session.id === target.id);
  return state.subscriptions.some((subscription) => subscriptionId(subscription.endpoint) === target.id);
}

function withoutTarget(state: PersonState, target: RemovableTarget): PersonState {
  if (target.kind === "desktop")
    return { ...state, devices: state.devices.filter((device) => device.id !== target.id) };
  if (target.kind === "session") return withoutSession(state, target.id);
  return {
    ...state,
    subscriptions: state.subscriptions.filter((subscription) => subscriptionId(subscription.endpoint) !== target.id),
  };
}

export function createDevicesRoute(options: {
  verify: ServiceCallVerifier | null;
  computers: Computers;
  store: PersonStore;
  forgetAccess: ForgetAccess;
  json: (response: ServerResponse, status: number, body: unknown) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json, verify } = options;

  const list = async (url: URL): Promise<GatewayDevicePage | null> => {
    const cursor = url.searchParams.get("cursor");
    if (cursor !== null && !ComputerName.safeParse(cursor).success) return null;
    const all = (await options.computers.list()).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const after = cursor === null ? all : all.filter((listing) => listing.name > cursor);
    const page = after.slice(0, devicesPageSize);
    const states = await Promise.all(page.map((listing) => options.store.read(listing.name)));
    return {
      devices: page.flatMap((listing, index) => devicesOf(listing, states[index] ?? emptyState)),
      nextCursor: after.length > page.length ? (page.at(-1)?.name ?? null) : null,
    };
  };

  const remove = async (target: Target): Promise<number> => {
    if (target.kind === "computer") return 400;
    const { before } = await changeAccess(
      options.store,
      target.computer,
      (current) => withoutTarget(current, target),
      options.forgetAccess,
    );
    return hasTarget(before, target) ? 204 : 404;
  };

  return async (request, response, url) => {
    if (url.pathname !== gatewayDevicesPath && !url.pathname.startsWith(`${gatewayDevicesPath}/`)) return false;
    if (!verify) {
      json(response, 404, { error: "not_found" });
      return true;
    }
    if ((await verify(request, "")) !== "org") {
      json(response, 401, { error: "unsigned" });
      return true;
    }
    try {
      if (url.pathname === gatewayDevicesPath && request.method === "GET") {
        const page = await list(url);
        if (!page) json(response, 400, { error: "invalid" });
        else json(response, 200, page);
        return true;
      }
      const target = request.method === "DELETE" ? readTarget(url.pathname.slice(gatewayDevicesPath.length + 1)) : null;
      if (!target) {
        json(response, 404, { error: "not_found" });
        return true;
      }
      const status = await remove(target);
      if (status === 204) {
        response.writeHead(204, { "cache-control": "no-store" });
        response.end();
      } else {
        json(response, status, { error: status === 400 ? "not_removable" : "not_found" });
      }
    } catch {
      json(response, 503, { error: "unavailable" });
    }
    return true;
  };
}

const emptyState: PersonState = emptyPersonState();
