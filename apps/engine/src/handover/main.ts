import "@polen/shared/legacy-environment";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { ComputerName, parseIdentityKey } from "@polen/identity";
import { deriveSlotKey } from "@polen/identity/handover";
import { SlotName } from "@polen/shared/handover";
import { EngineDoor } from "./door.ts";
import { ForkedEngine } from "./engine-process.ts";
import { SlotLedgerFile } from "./ledger.ts";

const Port = z.coerce.number().int().min(1).max(65535);

const env = z
  .object({
    POLEN_SLOT: SlotName,
    POLEN_PORT: Port,
    POLEN_PEER_PORT: Port,
    POLEN_HOST: z.string().default("127.0.0.1"),
    POLEN_DATA_DIR: z.string().startsWith("/"),
    POLEN_COMPUTER: ComputerName,
    POLEN_IDENTITY_KEY: z.string().min(1),
  })
  .parse(process.env);

const engine = new ForkedEngine({
  script: fileURLToPath(new URL("../main.ts", import.meta.url)),
  socketPath: join(tmpdir(), `polen-engine-${env.POLEN_SLOT}-${process.pid}.sock`),
  env: { ...process.env, POLEN_HOST: "127.0.0.1", POLEN_PORT: "0" },
});

const door = new EngineDoor({
  slot: env.POLEN_SLOT,
  peer: { host: "127.0.0.1", port: env.POLEN_PEER_PORT },
  key: deriveSlotKey(parseIdentityKey(env.POLEN_IDENTITY_KEY)),
  computer: env.POLEN_COMPUTER,
  engine,
  ledger: new SlotLedgerFile(env.POLEN_DATA_DIR),
  onLost: () => process.exit(1),
});

const server = createServer((request, response) => void door.handle(request, response));
server.requestTimeout = 0;
server.on("upgrade", (request, socket, head) => void door.upgrade(request, socket, head));

const shutdown = () => {
  server.close();
  void door.close().finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(env.POLEN_PORT, env.POLEN_HOST, () => {
  process.stdout.write(`Slot ${env.POLEN_SLOT} is listening on port ${env.POLEN_PORT}\n`);
  door.start().catch(() => process.exit(1));
});
