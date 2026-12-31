import { createAdaptorServer } from "@hono/node-server";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WorkbenchClient } from "@polen/workbench";
import { workbenchProtocol } from "@polen/workbench/protocol";
import { createEngine, type Engine } from "../app.ts";
import type { EngineConfig } from "../config.ts";
import { DoorMessage, type EngineMessage } from "./messages.ts";

const tell = (message: EngineMessage) =>
  new Promise<void>((resolve) => {
    if (!process.send) return resolve();
    process.send(message, undefined, undefined, () => resolve());
  });

async function workbenchFits(config: EngineConfig): Promise<boolean> {
  const socketPath = config.server?.workbenchSocket;
  if (!socketPath) return true;
  const running = await new WorkbenchClient({ socketPath }).protocol();
  return running === null || running >= workbenchProtocol;
}

export function runBehindDoor(config: EngineConfig, socketPath: string): void {
  let engine: Engine | null = null;
  const servers: Server[] = [];

  const leave = () => {
    for (const server of servers) server.close();
    engine?.close();
    process.exit(0);
  };

  const open = async (resumed: boolean) => {
    const opened = await createEngine(config, { resumed });
    engine = opened;
    const listen = async (start: (server: Server, ready: () => void) => void) => {
      const server = createAdaptorServer({ fetch: opened.app.fetch }) as Server;
      opened.attachUpgrade(server);
      servers.push(server);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        start(server, resolve);
      });
      return server;
    };
    const own = await listen((server, ready) => server.listen(0, "127.0.0.1", ready));
    opened.setPort((own.address() as AddressInfo).port);
    await listen((server, ready) => server.listen(socketPath, ready));
  };

  process.on("message", (raw) => {
    const parsed = DoorMessage.safeParse(raw);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type === "open") {
      void open(message.resumed).then(
        () => tell({ type: "opened" }),
        async (error: unknown) => {
          console.error("engine did not open", error instanceof Error ? error.name : "unknown");
          await tell({ type: "open_failed" });
          process.exit(1);
        },
      );
      return;
    }
    const reasons = engine?.busy() ?? [];
    if (message.type === "busy") {
      void tell({ type: "busy", reasons });
      return;
    }
    const told = tell({ type: "closing", reasons });
    if (reasons.length > 0) return;
    engine?.close();
    engine = null;
    void told.then(leave);
  });
  process.on("disconnect", leave);
  process.on("SIGINT", leave);
  process.on("SIGTERM", leave);
  void workbenchFits(config).then((workbench) => tell({ type: "loaded", workbench }));
}
