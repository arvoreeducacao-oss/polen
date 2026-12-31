import "@polen/shared/legacy-environment";
import { z } from "zod";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier } from "@polen/identity/device";
import { GatewayComputerOwners, openPostgres, postgresNonceStore } from "@polen/service";
import { brand } from "@polen/shared/brand";
import { openBlobStore } from "./blob-store.ts";
import { loadDriveConfig, takeDriveMasterKey, takeDriveOrgKey } from "./config.ts";
import { migrate } from "./db.ts";
import { createDocumentRoomServer } from "./document-room-server.ts";
import { DocumentRooms } from "./document-rooms.ts";
import { driveKeyResolver } from "./keys.ts";
import { OrgNotifications, silentNotifier } from "./notify.ts";

const RoomEnv = z.object({
  POLEN_ROOMS_PORT: z.coerce.number().int().min(1).max(65535).default(8094),
  POLEN_ROOMS_SHUTDOWN_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),
  POLEN_ROOMS_VERSION_SECONDS: z.coerce.number().int().min(5).max(3_600).default(300),
});

const roomEnv = RoomEnv.parse(process.env);
const config = loadDriveConfig();
const driveMasterKey = takeDriveMasterKey();
const driveOrgKey = takeDriveOrgKey(config.orgUrl);
const database = openPostgres(config.databaseUrl, { iamAuth: config.databaseIamAuth });
await migrate(database);

const rooms = new DocumentRooms(
  database,
  { versionDelayMs: roomEnv.POLEN_ROOMS_VERSION_SECONDS * 1_000 },
  {
    store: openBlobStore(config.blobs),
    notifier:
      config.orgUrl && driveOrgKey
        ? new OrgNotifications({ orgUrl: config.orgUrl, orgKey: driveOrgKey })
        : silentNotifier,
  },
);
const { server, close } = createDocumentRoomServer({
  sql: database,
  rooms,
  verifier: new DeviceCallVerifier({
    keyFor: driveKeyResolver(driveMasterKey),
    firstUse: postgresNonceStore(database),
  }),
  owners: new GatewayComputerOwners({
    gatewayUrl: config.gatewayUrl,
    serviceKey: deriveServiceKey(driveMasterKey, "drive"),
    service: "drive",
  }),
  allowedDomains: config.allowedDomains,
  agentsDomain: config.agentsDomain,
  serviceCalls: new DeviceCallVerifier({
    keyFor: (device) =>
      device.kind === "service" && device.name === "drive" ? deriveServiceKey(driveMasterKey, "drive") : null,
    firstUse: postgresNonceStore(database),
  }),
});

server.listen(roomEnv.POLEN_ROOMS_PORT, config.host, () => {
  process.stdout.write(`${brand.name} document rooms are listening on ${config.host}:${roomEnv.POLEN_ROOMS_PORT}\n`);
});

let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => {
    process.stderr.write("Document rooms did not stop in time\n");
    process.exit(1);
  }, roomEnv.POLEN_ROOMS_SHUTDOWN_MS);
  deadline.unref();
  void close()
    .catch(() => process.stderr.write("Saving document rooms on shutdown failed\n"))
    .then(() => database.close())
    .finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
