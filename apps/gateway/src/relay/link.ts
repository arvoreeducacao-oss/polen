import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { ComputerName, type Person } from "@polen/identity";
import type { Computers } from "../computers.ts";
import type { DeviceNotifier } from "../device-notices.ts";
import type { PersonStore } from "../push/store.ts";
import {
  DeviceName,
  PublicKey,
  challengeOf,
  deviceLimit,
  hashLinkCode,
  linkCode,
  newDevice,
  pendingLinkLimit,
} from "./devices.ts";

export const linkPath = "/gateway/devices/link";
export const linkTokenPath = "/gateway/devices/token";

const linkLifetimeMs = 5 * 60_000;
const codeVersion = "polenl";
const acceptedCodeVersions: readonly string[] = [codeVersion, "mossl"];

const LoopbackRedirect = z
  .string()
  .max(512)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "http:" &&
        url.hostname === "127.0.0.1" &&
        url.port !== "" &&
        url.username === "" &&
        url.password === "" &&
        url.hash === ""
      );
    } catch {
      return false;
    }
  });

export const LinkRequest = z.object({
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  public_key: PublicKey,
  name: DeviceName,
  redirect_uri: LoopbackRedirect,
  state: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
});
export type LinkRequest = z.infer<typeof LinkRequest>;

const TokenRequest = z.object({
  code: z.string().max(200),
  verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});

export type LinkPageInput =
  { kind: "confirm"; request: LinkRequest; code: string } | { kind: "invalid" } | { kind: "full" };

function readBody(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > 8192) {
        request.destroy();
        resolve(null);
      }
    });
    request.on("end", () => resolve(text));
    request.on("error", () => resolve(null));
  });
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  try {
    return JSON.parse((await readBody(request)) ?? "");
  } catch {
    return null;
  }
}

function readCode(value: string): { computer: string } | null {
  const parts = value.split(".");
  if (
    parts.length !== 3 ||
    !acceptedCodeVersions.includes(parts[0] ?? "") ||
    !/^[A-Za-z0-9_-]{43}$/.test(parts[2] ?? "")
  )
    return null;
  const computer = ComputerName.safeParse(parts[1]);
  return computer.success ? { computer: computer.data } : null;
}

export function createLink(options: {
  publicOrigin: string;
  store: PersonStore;
  computers: Computers;
  personOf: (request: IncomingMessage) => Promise<Person | null>;
  signInRedirect: (request: IncomingMessage, response: ServerResponse) => void;
  page: (request: IncomingMessage, response: ServerResponse, status: number, input: LinkPageInput) => void;
  json: (response: ServerResponse, status: number, body: unknown) => void;
  notifyDevice?: DeviceNotifier;
  now?: () => Date;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const now = options.now ?? (() => new Date());
  const { json, page } = options;

  const show = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const person = await options.personOf(request);
    if (!person) return options.signInRedirect(request, response);
    const parsed = LinkRequest.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) return page(request, response, 400, { kind: "invalid" });
    const { devices } = await options.store.read(options.computers.nameFor(person));
    if (devices.length >= deviceLimit) return page(request, response, 409, { kind: "full" });
    page(request, response, 200, {
      kind: "confirm",
      request: parsed.data,
      code: linkCode(parsed.data.public_key, parsed.data.challenge),
    });
  };

  const confirm = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.headers.origin !== options.publicOrigin) return json(response, 403, { error: "forbidden" });
    const person = await options.personOf(request);
    if (!person) return options.signInRedirect(request, response);
    const body = await readBody(request);
    const parsed = LinkRequest.safeParse(Object.fromEntries(new URLSearchParams(body ?? "")));
    if (!parsed.success) return page(request, response, 400, { kind: "invalid" });
    const computer = options.computers.nameFor(person);
    const code = `${codeVersion}.${computer}.${randomBytes(32).toString("base64url")}`;
    const moment = now();
    let full = false;
    await options.store.update(computer, (state) => {
      full = state.devices.length >= deviceLimit;
      if (full) return state;
      const live = state.pendingLinks.filter((link) => Date.parse(link.expiresAt) > moment.getTime());
      return {
        ...state,
        pendingLinks: [
          ...live.slice(-(pendingLinkLimit - 1)),
          {
            codeHash: hashLinkCode(code),
            challenge: parsed.data.challenge,
            publicKey: parsed.data.public_key,
            name: parsed.data.name,
            person,
            expiresAt: new Date(moment.getTime() + linkLifetimeMs).toISOString(),
          },
        ],
      };
    });
    if (full) return page(request, response, 409, { kind: "full" });
    const target = new URL(parsed.data.redirect_uri);
    target.searchParams.set("code", code);
    target.searchParams.set("state", parsed.data.state);
    response.writeHead(303, {
      location: target.toString(),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    });
    response.end();
  };

  const exchange = async (request: IncomingMessage, response: ServerResponse) => {
    const decoded = await readJson(request);
    const parsed = TokenRequest.safeParse(decoded);
    const target = parsed.success ? readCode(parsed.data.code) : null;
    if (!parsed.success || !target) return json(response, 400, { error: "invalid_code" });
    const codeHash = hashLinkCode(parsed.data.code);
    const moment = now();
    let outcome: { status: number; body: unknown } = { status: 400, body: { error: "invalid_code" } };
    const linked: { device?: { email: string; id: string; name: string } } = {};
    await options.store.update(target.computer, (state) => {
      linked.device = undefined;
      const link = state.pendingLinks.find((item) => item.codeHash === codeHash);
      const pendingLinks = state.pendingLinks.filter(
        (item) => item.codeHash !== codeHash && Date.parse(item.expiresAt) > moment.getTime(),
      );
      if (
        !link ||
        Date.parse(link.expiresAt) <= moment.getTime() ||
        challengeOf(parsed.data.verifier) !== link.challenge
      ) {
        return { ...state, pendingLinks };
      }
      if (options.computers.nameFor(link.person) !== target.computer) return { ...state, pendingLinks };
      if (state.devices.length >= deviceLimit) {
        outcome = { status: 409, body: { error: "too_many_devices" } };
        return { ...state, pendingLinks };
      }
      const created = newDevice({
        computer: target.computer,
        name: link.name,
        person: link.person,
        now: moment,
        publicKey: link.publicKey,
      });
      outcome = {
        status: 201,
        body: {
          computer: target.computer,
          device: { id: created.device.id, name: created.device.name, createdAt: created.device.createdAt },
          token: created.token,
        },
      };
      linked.device = { email: link.person.email, id: created.device.id, name: created.device.name };
      return { ...state, pendingLinks, devices: [...state.devices, created.device] };
    });
    if (outcome.status === 201 && linked.device) {
      const { email, id, name } = linked.device;
      options.notifyDevice?.({ email, device: { id: `desktop:${id}`, kind: "desktop", name }, at: moment });
    }
    json(response, outcome.status, outcome.body);
  };

  return async (request, response, url) => {
    if (url.pathname === linkPath && request.method === "GET") {
      await show(request, response, url);
      return true;
    }
    if (url.pathname === linkPath && request.method === "POST") {
      await confirm(request, response);
      return true;
    }
    if (url.pathname === linkTokenPath && request.method === "POST") {
      await exchange(request, response);
      return true;
    }
    return false;
  };
}
