import "@polen/shared/legacy-environment";
import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier } from "@polen/identity/device";
import { drainServer, GatewayComputerOwners, openPostgres, postgresNonceStore } from "@polen/service";
import { createOrgApp } from "./app.ts";
import { PostHogFeatureFlags, noFeatureFlags } from "./feature-flags.ts";
import { identityIssuerFor } from "./identity.ts";
import { createIdentityKeysApp } from "./identity-keys.ts";
import { purgeExpiredContent } from "./chats.ts";
import { readPolicies } from "./company.ts";
import { CachedDevices, GatewayDevices } from "./devices.ts";
import {
  loadOrgConfig,
  takeColmeiaApiKey,
  colmeiaSettings,
  takeGeminiLiveKey,
  takeLangfuseSecretKey,
  takeOrgMasterKey,
  takeOrgSecretKey,
  takeSmtpPassword,
} from "./config.ts";
import { serviceKeyResolver, orgKeyResolver } from "./keys.ts";
import { LangfuseTraces } from "./llm-traces.ts";
import { MailOutbox, pruneMailOutbox } from "./mail/outbox.ts";
import { SmtpTransport } from "./mail/smtp.ts";
import { migrateOrg } from "./migrations.ts";
import { Notifier } from "./notifications.ts";
import { PhoneNotices } from "./phone-notices.ts";
import { NoticeServiceWidgets } from "./widget-phones.ts";
import { WidgetReader } from "./widget-reader.ts";
import { AgentDirectWorker, pruneDirectMessages } from "./agent-direct.ts";
import { GatewayAgentTurns } from "./agent-turns.ts";
import { managedFetch } from "./managed-mcp.ts";
import { systemLookup } from "./upstream.ts";
import { readSlackAppSecrets } from "./slack-app.ts";
import { pruneSlackEvents } from "./slack/events.ts";
import { GatewaySlackTurns } from "./slack/gateway-turns.ts";
import { SlackListenerLease } from "./slack/lease.ts";
import { DriveSlackClient } from "./slack/drive-access.ts";
import { SlackLinkAccess } from "./slack/link-access.ts";
import { SlackListener } from "./slack/listener.ts";
import { SlackWorker } from "./slack/worker.ts";
import { geminiLiveTokens } from "@polen/shared";
import { brand } from "@polen/shared/brand";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const config = loadOrgConfig();
const orgMasterKey = takeOrgMasterKey();
const secretKey = takeOrgSecretKey();
const smtpPassword = takeSmtpPassword();
const langfuseSecretKey = takeLangfuseSecretKey();
const colmeiaApiKey = takeColmeiaApiKey();
const colmeia = colmeiaSettings(config.colmeia);
const geminiLiveKey = takeGeminiLiveKey();
const database = openPostgres(config.databaseUrl, { iamAuth: config.databaseIamAuth });
await migrateOrg(database);

const companyDefaults = { name: config.companyName, domains: config.allowedDomains };
const mail = config.mail;
const mailReady = mail !== null && (mail.user === null || smtpPassword !== null);
if (mail && !mailReady) process.stderr.write("polen-org: e-mail is off because POLEN_ORG_SMTP_PASSWORD is missing\n");
const outbox =
  mail && mailReady
    ? new MailOutbox({
        sql: database,
        transport: new SmtpTransport({
          host: mail.host,
          port: mail.port,
          security: mail.security,
          user: mail.user,
          password: smtpPassword,
          clientName: mail.from.slice(mail.from.lastIndexOf("@") + 1),
        }),
        fromAddress: mail.from,
        allowedDomains: config.allowedDomains,
      })
    : null;
const notifier =
  mail && outbox && config.publicUrl
    ? new Notifier({
        sql: database,
        company: companyDefaults,
        publicUrl: config.publicUrl,
        fromAddress: mail.from,
        defaultLocale: mail.locale,
        onQueued: () => outbox.kick(),
      })
    : null;

if (config.langfuse && !langfuseSecretKey) {
  process.stderr.write("polen-org: Langfuse traces are off because POLEN_ORG_LANGFUSE_SECRET_KEY is missing\n");
}
const traces =
  config.langfuse && langfuseSecretKey
    ? new LangfuseTraces({
        url: config.langfuse.url,
        publicKey: config.langfuse.publicKey,
        secretKey: langfuseSecretKey,
      })
    : null;
traces?.start();

const firstUse = postgresNonceStore(database, "org_device_nonces");
const slackTurns = new GatewaySlackTurns({
  gatewayUrl: config.gatewayUrl,
  serviceKey: deriveServiceKey(orgMasterKey, "org"),
});
const agentTurns = new GatewayAgentTurns({
  gatewayUrl: config.gatewayUrl,
  serviceKey: deriveServiceKey(orgMasterKey, "org"),
});
const owners = new GatewayComputerOwners({
  gatewayUrl: config.gatewayUrl,
  serviceKey: deriveServiceKey(orgMasterKey, "org"),
  service: "org",
});
const phoneNotices = config.phoneNotices
  ? new PhoneNotices({
      ...config.phoneNotices,
      sql: database,
      owners,
      allowedDomains: config.allowedDomains,
      defaultLocale: config.locale,
    })
  : null;
const featureFlags = config.featureFlags ? new PostHogFeatureFlags(config.featureFlags) : noFeatureFlags;
const widgetPhones = config.phoneNotices ? new NoticeServiceWidgets(config.phoneNotices) : null;
const widgetReader = widgetPhones
  ? new WidgetReader({
      sql: database,
      calls: {
        sql: database,
        secretKey,
        identity: identityIssuerFor({ secretKey, publicUrl: config.publicUrl, internalUrl: config.internalUrl }),
        lookup: systemLookup,
      },
      phones: widgetPhones,
      featureFlags,
    })
  : null;
const app = createOrgApp({
  sql: database,
  verifier: new DeviceCallVerifier({ keyFor: orgKeyResolver(orgMasterKey), firstUse }),
  serviceVerifier: new DeviceCallVerifier({ keyFor: serviceKeyResolver(orgMasterKey), firstUse }),
  owners,
  allowedDomains: config.allowedDomains,
  fixedAdmins: config.fixedAdmins,
  agentsDomain: config.agentsDomain,
  companyName: config.companyName,
  internalUrl: config.internalUrl,
  publicUrl: config.publicUrl,
  colmeiaApiKey,
  colmeia,
  secretKey,
  devices: new CachedDevices(new GatewayDevices({ gatewayUrl: config.gatewayUrl, orgMasterKey })),
  notifier,
  phoneNotices,
  traces,
  featureFlags,
  widgetPhones,
  phoneApp: config.phoneNotices?.appName ?? null,
  onPhoneWidget: () => widgetReader?.kick(),
  agentVoice: geminiLiveKey ? { apiKey: geminiLiveKey, mint: geminiLiveTokens() } : null,
  computerChoices: config.computerChoices,
  onDirectMessage: () => directTurns.kick(),
  agentTurns,
  meetingTurns: slackTurns,
});
outbox?.start();
widgetReader?.start();

const slackApp = () => readSlackAppSecrets(database, secretKey);
const slackWorker = new SlackWorker({
  sql: database,
  app: slackApp,
  turns: slackTurns,
  allowedDomains: config.allowedDomains,
  company: config.companyName,
  publicUrl: config.publicUrl,
  defaultLocale: config.locale,
});
const directTurns = new AgentDirectWorker({
  sql: database,
  app: slackApp,
  turns: agentTurns,
  defaultLocale: config.locale,
  allowedDomains: config.allowedDomains,
  secretKey,
  webhooks: { fetch: managedFetch(systemLookup), lookup: systemLookup, now: Date.now, sleep: delay },
});
const slackLinks =
  config.driveUrl && config.publicUrl
    ? new SlackLinkAccess({
        sql: database,
        app: slackApp,
        drive: new DriveSlackClient({ driveUrl: config.driveUrl, driveKey: deriveServiceKey(orgMasterKey, "drive") }),
        publicUrl: config.publicUrl,
        allowedDomains: config.allowedDomains,
        defaultLocale: config.locale,
      })
    : null;
const slackListener = new SlackListener({
  sql: database,
  lease: new SlackListenerLease(database),
  app: slackApp,
  onQueued: () => slackWorker.kick(),
  onDirectMessage: () => directTurns.kick(),
  links: slackLinks,
});
slackWorker.start();
slackListener.start();
directTurns.start();

const purgeEveryMs = 60 * 60_000;
const purge = async () => {
  try {
    const retentionDays = (await readPolicies(database)).policies.privacy.chatRetentionDays;
    await purgeExpiredContent(database, retentionDays);
    await pruneMailOutbox(database, new Date());
    await pruneSlackEvents(database, new Date());
    await pruneDirectMessages(database, new Date());
  } catch {
    process.stderr.write("polen-org: the retention purge did not finish\n");
  }
};
void purge();
const purgeTimer = setInterval(() => void purge(), purgeEveryMs);
purgeTimer.unref();

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, () => {
  process.stdout.write(`${brand.name} organization service is listening on ${config.host}:${config.port}\n`);
});

const keysServer =
  config.keysPort !== null && config.keysPort !== config.port
    ? serve(
        {
          fetch: createIdentityKeysApp(
            identityIssuerFor({ secretKey, publicUrl: config.publicUrl, internalUrl: config.internalUrl }),
          ).fetch,
          hostname: config.host,
          port: config.keysPort,
        },
        () => {
          process.stdout.write(`${brand.name} identity keys are served on ${config.host}:${config.keysPort}\n`);
        },
      )
    : null;

const drainLimitMs = 10 * 60_000;
let stopping: Promise<void> | null = null;

const shutdown = async (limitMs: number) => {
  clearInterval(purgeTimer);
  void outbox?.stop();
  void widgetReader?.stop();
  void slackListener.stop();
  void slackWorker.stop();
  void directTurns.stop();
  await Promise.all([server, keysServer].map((each) => (each ? drainServer(each as Server, limitMs) : null)));
  await traces?.stop();
  await database.close();
};
const stop = (limitMs: number) => {
  stopping ??= shutdown(limitMs).finally(() => process.exit(0));
};
process.on("SIGTERM", () => stop(drainLimitMs));
process.on("SIGINT", () => stop(0));
