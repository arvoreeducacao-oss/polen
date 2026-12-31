import "@polen/shared/legacy-environment";
import { serve } from "@hono/node-server";
import { deriveServiceKey } from "@polen/identity";
import { purgeExpiredAppSecrets } from "./apps.ts";
import { purgeExpiredWriteRequests } from "./app-writes.ts";
import { DeviceCallVerifier } from "@polen/identity/device";
import { GatewayComputerOwners, openPostgres, postgresNonceStore } from "@polen/service";
import { createDriveApp } from "./app.ts";
import { openBlobStore } from "./blob-store.ts";
import { loadDriveConfig, takeDriveMasterKey, takeDriveOrgKey } from "./config.ts";
import { migrate } from "./db.ts";
import { transferDepartedItems } from "./departures.ts";
import { AgentSync } from "./agent-sync.ts";
import { DirectorySync } from "./directory-sync.ts";
import { OrgNotifications } from "./notify.ts";
import { RoomAgentClient } from "./room-agent.ts";
import { driveKeyResolver } from "./keys.ts";
import { purgeOrphanBlobs } from "./orphan-blobs.ts";
import { pruneDesignPictures } from "./design-pictures.ts";
import { purgeExpiredTrash } from "./trash.ts";
import { indexPendingItems } from "./search.ts";
import { brand } from "@polen/shared/brand";
import { chromiumRenderer, remoteRenderer } from "./screen-render.ts";
import { OrgCompanyFonts } from "./company-fonts.ts";
import { ScreenShots } from "./screen-shots.ts";
import { SlackPreviewImages, deriveSlackPreviewKey } from "./slack-preview-image.ts";
import { UploadTickets, deriveUploadTicketKey } from "./upload-tickets.ts";

const config = loadDriveConfig();
const driveMasterKey = takeDriveMasterKey();
const driveOrgKey = takeDriveOrgKey(config.orgUrl);
const database = openPostgres(config.databaseUrl, { iamAuth: config.databaseIamAuth });
await migrate(database);

const blobs = openBlobStore(config.blobs);
const renderer =
  config.render.kind === "remote"
    ? remoteRenderer(config.render.url)
    : config.render.kind === "local"
      ? chromiumRenderer({ executablePath: config.render.executablePath })
      : null;
const shots = new ScreenShots(database, blobs, renderer);
if (config.orgUrl && driveOrgKey)
  shots.companyFonts = new OrgCompanyFonts({ sql: database, orgUrl: config.orgUrl, orgKey: driveOrgKey });
const app = createDriveApp({
  sql: database,
  shots,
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
  blobs,
  ...(config.roomsUrl
    ? { rooms: new RoomAgentClient({ url: config.roomsUrl, key: deriveServiceKey(driveMasterKey, "drive") }) }
    : {}),
  apps: config.publicUrl
    ? {
        publicUrl: config.publicUrl,
        gatewayCalls: new DeviceCallVerifier({
          keyFor: (device) =>
            device.kind === "service" && device.name === "gateway" ? deriveServiceKey(driveMasterKey, "gateway") : null,
          firstUse: postgresNonceStore(database),
        }),
        uploadTickets: new UploadTickets({ key: deriveUploadTicketKey(driveMasterKey) }),
      }
    : null,
  slackPreviewImages:
    renderer && config.publicUrl
      ? new SlackPreviewImages({
          sql: database,
          blobs,
          renderer,
          key: deriveSlackPreviewKey(driveMasterKey),
          publicUrl: config.publicUrl,
        })
      : null,
  meetingCalls: new DeviceCallVerifier({
    keyFor: (device) =>
      device.kind === "service" && device.name === "meetings" ? deriveServiceKey(driveMasterKey, "meetings") : null,
    firstUse: postgresNonceStore(database),
  }),
  ...(config.orgUrl && driveOrgKey
    ? {
        notifier: new OrgNotifications({ orgUrl: config.orgUrl, orgKey: driveOrgKey }),
        orgCalls: new DeviceCallVerifier({
          keyFor: (device) => (device.kind === "service" && device.name === "org" ? driveOrgKey : null),
          firstUse: postgresNonceStore(database),
        }),
      }
    : {}),
});

const directorySyncMs = 30_000;
let directoryTimer: ReturnType<typeof setInterval> | null = null;
if (config.orgUrl && driveOrgKey) {
  const directory = new DirectorySync({
    sql: database,
    orgUrl: config.orgUrl,
    orgKey: driveOrgKey,
    allowedDomains: config.allowedDomains,
  });
  const syncDirectory = () => {
    void directory.syncOnce().then(
      (result) => {
        if (!result.ok) process.stderr.write(`Directory sync failed: ${result.reason}\n`);
      },
      () => process.stderr.write("Directory sync failed: error\n"),
    );
  };
  const agents = config.agentsDomain
    ? new AgentSync({ sql: database, orgUrl: config.orgUrl, orgKey: driveOrgKey, agentsDomain: config.agentsDomain })
    : null;
  const syncAgents = () => {
    if (!agents) return;
    void agents.syncOnce().then(
      (result) => {
        if (!result.ok) process.stderr.write(`Agent sync failed: ${result.reason}\n`);
      },
      () => process.stderr.write("Agent sync failed: error\n"),
    );
  };
  syncDirectory();
  syncAgents();
  directoryTimer = setInterval(() => {
    syncDirectory();
    syncAgents();
  }, directorySyncMs);
  directoryTimer.unref();
}

const departuresMs = 6 * 60 * 60 * 1000;
const transferDeparted = () => {
  void transferDepartedItems(database).then(
    (summary) => {
      if (summary.people > 0 || summary.waiting > 0) {
        process.stdout.write(
          `Departed people: ${summary.people} handed over (${summary.items} items), ${summary.waiting} waiting for someone to receive them\n`,
        );
      }
    },
    () => process.stderr.write("Handing over departed people's items failed\n"),
  );
};
transferDeparted();
const departuresTimer = setInterval(transferDeparted, departuresMs);
departuresTimer.unref();

const trashPurgeMs = 60 * 60 * 1000;
const purgeOrphans = () =>
  pruneDesignPictures(database)
    .catch(() => {
      process.stderr.write("Deleting unused frame pictures failed\n");
      return 0;
    })
    .then(() => purgeOrphanBlobs(database, blobs))
    .then(
      (summary) => {
        if (summary.blobs > 0) {
          process.stdout.write(`Storage: ${summary.blobs} files nothing points to deleted (${summary.bytes} bytes)\n`);
        }
      },
      () => process.stderr.write("Deleting unused files failed\n"),
    );
const purgeTrash = () => {
  void purgeExpiredTrash(database)
    .then(
      (summary) => {
        if (summary.roots > 0) {
          process.stdout.write(
            `Trash: ${summary.roots} expired items deleted (${summary.items} with their contents)\n`,
          );
        }
      },
      () => process.stderr.write("Emptying expired trash failed\n"),
    )
    .then(purgeOrphans);
};
purgeTrash();
const purgeAppSecrets = () => {
  void purgeExpiredAppSecrets(database)
    .then(() => purgeExpiredWriteRequests(database))
    .catch(() => process.stderr.write("Removing expired app sign-ins failed\n"));
};
purgeAppSecrets();
const appSecretsTimer = setInterval(purgeAppSecrets, trashPurgeMs);
appSecretsTimer.unref();
const trashTimer = setInterval(purgeTrash, trashPurgeMs);
trashTimer.unref();
const searchIndexMs = 10_000;
let indexing = false;
const indexSearch = () => {
  if (indexing) return;
  indexing = true;
  void indexPendingItems(database, blobs)
    .catch(() => process.stderr.write("Search indexing failed\n"))
    .finally(() => {
      indexing = false;
    });
};
indexSearch();
const searchTimer = setInterval(indexSearch, searchIndexMs);
searchTimer.unref();

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, () => {
  process.stdout.write(`${brand.name} Drive is listening on ${config.host}:${config.port}\n`);
});

const shutdown = () => {
  clearInterval(departuresTimer);
  clearInterval(trashTimer);
  clearInterval(appSecretsTimer);
  clearInterval(searchTimer);
  if (directoryTimer) clearInterval(directoryTimer);
  server.close();
  void Promise.allSettled([renderer?.close(), database.close()]).finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
