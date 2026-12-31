import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ComputerName, type Person } from "@polen/identity";
import { brand } from "@polen/shared/brand";
import type { ExecutorAdmission } from "./executor.ts";
import { safeNext } from "./own-path.ts";
import { windowTicketLimit, type PersonStore } from "./push/store.ts";

export const windowTicketPath = "/gateway/desktop/window-ticket";
export const windowPath = "/gateway/desktop/window";

const ticketLifetimeMs = 60_000;

function hashTicket(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

const maxNextLength = 500;

export function fromDesktopApp(userAgent: string | undefined): boolean {
  const products = (userAgent ?? "").split(/\s+/);
  return (
    products.some((product) => product.startsWith(`${brand.slug}/`)) &&
    products.some((product) => product.startsWith("Electron/"))
  );
}

function readTicket(value: string | null): { computer: string; secret: string } | null {
  const [computer, secret, ...rest] = (value ?? "").split(".");
  if (rest.length > 0 || !computer || !secret) return null;
  if (!ComputerName.safeParse(computer).success || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  return { computer, secret };
}

export type DesktopWindowSession = (
  request: IncomingMessage,
  response: ServerResponse,
  input: { computer: string; person: Person; device: { id: string; name: string }; next: string },
) => Promise<void>;

export function createDesktopWindow(options: {
  publicOrigin: string;
  store: PersonStore;
  admit: (request: IncomingMessage, body?: string) => Promise<ExecutorAdmission>;
  signedInComputer: (request: IncomingMessage) => Promise<string | null>;
  startSession: DesktopWindowSession;
  refuse: (request: IncomingMessage, response: ServerResponse) => void;
  json: (response: ServerResponse, status: number, body: unknown) => void;
  now?: () => Date;
}) {
  const now = options.now ?? (() => new Date());

  const issue = async (request: IncomingMessage, response: ServerResponse) => {
    const admission = await options.admit(request);
    if (!admission.ok) {
      options.json(response, admission.status, { error: admission.status === 401 ? "unknown_device" : "forbidden" });
      return;
    }
    const { computer, device } = admission.session;
    const secret = randomBytes(32).toString("base64url");
    const at = now();
    await options.store.update(computer, (current) => ({
      ...current,
      windowTickets: [
        ...current.windowTickets.filter((ticket) => Date.parse(ticket.expiresAt) > at.getTime()),
        {
          hash: hashTicket(secret),
          device: device.id,
          expiresAt: new Date(at.getTime() + ticketLifetimeMs).toISOString(),
        },
      ].slice(-windowTicketLimit),
    }));
    options.json(response, 201, { url: `${options.publicOrigin}${windowPath}?ticket=${computer}.${secret}` });
  };

  const redeem = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    if (!fromDesktopApp(request.headers["user-agent"])) return options.refuse(request, response);
    const ticket = readTicket(url.searchParams.get("ticket"));
    if (!ticket) return options.refuse(request, response);
    const signedIn = await options.signedInComputer(request);
    if (signedIn && signedIn !== ticket.computer) return options.refuse(request, response);
    const hash = hashTicket(ticket.secret);
    const at = now().getTime();
    const waiting = (await options.store.read(ticket.computer)).windowTickets;
    if (!waiting.some((item) => item.hash === hash)) return options.refuse(request, response);
    const found: { device: string | null } = { device: null };
    const state = await options.store.update(ticket.computer, (current) => {
      const match = current.windowTickets.find((item) => item.hash === hash && Date.parse(item.expiresAt) > at);
      found.device = match?.device ?? null;
      return { ...current, windowTickets: current.windowTickets.filter((item) => item.hash !== hash) };
    });
    const device = state.devices.find((item) => item.id === found.device);
    if (!device?.publicKey || state.blocked) return options.refuse(request, response);
    const next = url.searchParams.get("next");
    await options.startSession(request, response, {
      computer: ticket.computer,
      person: device.person,
      device: { id: device.id, name: device.name },
      next: safeNext(next && next.length <= maxNextLength ? next : null),
    });
  };

  return async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname === windowTicketPath && request.method === "POST") {
      await issue(request, response);
      return true;
    }
    if (url.pathname === windowPath && request.method === "GET") {
      await redeem(request, response, url);
      return true;
    }
    return false;
  };
}
