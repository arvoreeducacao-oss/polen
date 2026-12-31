import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { Hono } from "hono";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import {
  DecideApprovalBody,
  DesktopMessage,
  type ApprovalDecision,
  type CloudMessage,
  type DesktopApprovals,
  type RelayedApproval,
} from "@polen/shared";
import { parseJson } from "../http/validation.ts";

export const relaySocketPath = "/api/relay/desktop";

const decisionTimeoutMs = 10_000;

const Arrival = z.object({
  device: z.string().regex(/^dev_[a-z0-9]{16}$/),
  name: z.string().min(1).max(60),
});

type Desktop = {
  id: string;
  name: string;
  socket: WebSocket;
  approvals: RelayedApproval[];
  waiting: Map<string, (ok: boolean) => void>;
};

export class RelayHub {
  private readonly desktops = new Map<string, Desktop>();
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 2_000_000 });
  private readonly onNewApproval: (approval: RelayedApproval, desktopName: string) => void;

  constructor(options: { onNewApproval: (approval: RelayedApproval, desktopName: string) => void }) {
    this.onNewApproval = options.onNewApproval;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(request.url ?? "/", "http://engine.invalid");
    if (url.pathname !== relaySocketPath) return false;
    const arrival = Arrival.safeParse(Object.fromEntries(url.searchParams));
    if (!arrival.success) {
      socket.destroy();
      return true;
    }
    this.server.handleUpgrade(request, socket, head, (client) =>
      this.attach(client, arrival.data.device, arrival.data.name),
    );
    return true;
  }

  private attach(socket: WebSocket, id: string, name: string): void {
    this.desktops.get(id)?.socket.close();
    const desktop: Desktop = { id, name, socket, approvals: [], waiting: new Map() };
    this.desktops.set(id, desktop);
    socket.on("message", (raw: Buffer) => {
      let decoded: unknown;
      try {
        decoded = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      const message = DesktopMessage.safeParse(decoded);
      if (!message.success) return;
      if (message.data.type === "approvals") {
        const pending = message.data.approvals.filter((approval) => approval.status === "pending");
        const known = new Set(desktop.approvals.map((approval) => approval.id));
        desktop.approvals = pending;
        for (const approval of pending) if (!known.has(approval.id)) this.onNewApproval(approval, name);
        return;
      }
      desktop.waiting.get(message.data.id)?.(message.data.ok);
      desktop.waiting.delete(message.data.id);
    });
    socket.on("close", () => {
      for (const resolve of desktop.waiting.values()) resolve(false);
      if (this.desktops.get(id) === desktop) this.desktops.delete(id);
    });
  }

  list(): DesktopApprovals[] {
    return [...this.desktops.values()].map(({ id, name, approvals }) => ({ id, name, approvals }));
  }

  decide(deviceId: string, approvalId: string, decision: ApprovalDecision): Promise<boolean> {
    const desktop = this.desktops.get(deviceId);
    if (!desktop || !desktop.approvals.some((approval) => approval.id === approvalId)) return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        desktop.waiting.delete(approvalId);
        resolve(false);
      }, decisionTimeoutMs);
      desktop.waiting.set(approvalId, (ok) => {
        clearTimeout(timer);
        if (ok) desktop.approvals = desktop.approvals.filter((approval) => approval.id !== approvalId);
        resolve(ok);
      });
      const message: CloudMessage = { type: "decide", id: approvalId, decision };
      desktop.socket.send(JSON.stringify(message));
    });
  }

  close(): void {
    for (const desktop of this.desktops.values()) desktop.socket.close();
    this.server.close();
  }
}

export function relayRoutes(hub: RelayHub): Hono {
  const app = new Hono();
  app.get("/approvals", (c) => c.json({ desktops: hub.list() }));
  app.post("/approvals/:device/:approval", async (c) => {
    const body = await parseJson(c, DecideApprovalBody);
    const ok = await hub.decide(c.req.param("device"), c.req.param("approval"), body.decision);
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });
  return app;
}
