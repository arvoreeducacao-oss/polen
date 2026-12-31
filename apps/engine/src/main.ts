import "@polen/shared/legacy-environment";
import { serve } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { createEngine } from "./app.ts";
import { loadConfig } from "./config.ts";
import { runBehindDoor } from "./handover/behind-door.ts";
import { engineSocketVariable } from "./handover/messages.ts";
import { brand } from "@polen/shared/brand";

const config = loadConfig();
const doorSocket = process.env[engineSocketVariable];

if (doorSocket) {
  delete process.env[engineSocketVariable];
  runBehindDoor(config, doorSocket);
} else {
  await serveAlone();
}

async function serveAlone(): Promise<void> {
  const engine = await createEngine(config);

  const server = serve({ fetch: engine.app.fetch, hostname: config.host, port: config.port }, (info: AddressInfo) => {
    engine.setPort(info.port);
    const base = `http://${config.host === "0.0.0.0" ? "127.0.0.1" : config.host}:${info.port}`;
    if (engine.gateway) {
      process.stdout.write(`${brand.name} is running in server mode on port ${info.port}, behind the gateway\n`);
      return;
    }
    const code = engine.auth.issueSignInCode();
    process.stdout.write(`${brand.name} is running at ${base}\n`);
    process.stdout.write(
      `Open this link to sign in (valid for 10 minutes, one use): ${base}/auth/sign-in?code=${code}\n`,
    );
  });

  engine.attachUpgrade(server);

  const shutdown = () => {
    server.close();
    engine.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
