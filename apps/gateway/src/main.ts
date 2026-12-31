import "@polen/shared/legacy-environment";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LocalComputers, StaticComputers, type Computers } from "./computers.ts";
import { loadGatewayConfig, takeGatewaySecrets, type GatewayConfig } from "./config.ts";
import { orgAgentCalls } from "./agent-call.ts";
import { orgComputerNotifier, orgDeviceNotifier } from "./device-notices.ts";
import { DockerApi, socketTransport } from "./docker/client.ts";
import { DockerComputers } from "./docker/computers.ts";
import { FileComputerRecords } from "./docker/records.ts";
import { KubernetesApi, inClusterNamespace, inClusterTransport } from "./kubernetes/client.ts";
import { KubernetesComputers } from "./kubernetes/computers.ts";
import { computerResourceNames, parseComputerTemplate } from "./kubernetes/template.ts";
import { readComputerChoices } from "./kubernetes/choices.ts";
import { WebPushSender } from "./push/sender.ts";
import { FilePersonStore, KubernetesPersonStore, MemoryPersonStore, type PersonStore } from "./push/store.ts";
import { OidcClient } from "./oidc.ts";
import { callbackPath, createGateway } from "./server.ts";
import { brand } from "@polen/shared/brand";

const config = loadGatewayConfig();
const secrets = takeGatewaySecrets();

const api =
  config.computers.kind === "kubernetes"
    ? new KubernetesApi({
        transport: inClusterTransport(),
        namespace: config.computers.namespace ?? inClusterNamespace(),
      })
    : null;

function personStoreFor(settings: GatewayConfig["computers"]): PersonStore {
  if (api && settings.kind === "kubernetes") {
    return new KubernetesPersonStore(api, computerResourceNames(settings.resourcePrefix).resource);
  }
  if (settings.kind === "docker") return new FilePersonStore(join(settings.stateDir, "people"));
  return new MemoryPersonStore();
}

const people = personStoreFor(config.computers);

function computersFor(settings: GatewayConfig["computers"]): Computers {
  if (settings.kind === "static") return new StaticComputers(settings);
  if (settings.kind === "local") return new LocalComputers(settings.people);
  if (settings.kind === "docker") {
    const choices = readComputerChoices(settings.optionsPath);
    return new DockerComputers({
      api: new DockerApi({ transport: socketTransport(settings.socketPath) }),
      records: new FileComputerRecords(join(settings.stateDir, "computers")),
      issuer: config.oidc.issuer,
      settings: settings.settings,
      identityMasterKey: secrets.identityMasterKey,
      driveMasterKey: secrets.driveMasterKey,
      orgMasterKey: secrets.orgMasterKey,
      idleSeconds: settings.idleSeconds,
      blocked: async (name) => (await people.read(name)).blocked,
      ...(choices ? { choices } : {}),
    });
  }
  if (!api) throw new Error("kubernetes_api_missing");
  const choices = readComputerChoices(settings.optionsPath);
  return new KubernetesComputers({
    api,
    issuer: config.oidc.issuer,
    template: parseComputerTemplate(readFileSync(settings.templatePath, "utf8")),
    identityMasterKey: secrets.identityMasterKey,
    driveMasterKey: secrets.driveMasterKey,
    orgMasterKey: secrets.orgMasterKey,
    port: settings.port,
    idleSeconds: settings.idleSeconds,
    blocked: async (name, maxAgeMs) =>
      ((maxAgeMs === undefined ? null : people.recent?.(name, maxAgeMs)) ?? (await people.read(name))).blocked,
    resourcePrefix: settings.resourcePrefix,
    handsOver: (email) => settings.handoverPeople?.includes(email.toLowerCase()) ?? true,
    ...(choices ? { choices } : {}),
  });
}

const gateway = createGateway(config, {
  computers: computersFor(config.computers),
  oidc: new OidcClient({
    issuer: config.oidc.issuer,
    clientId: config.oidc.clientId,
    clientSecret: secrets.oidcClientSecret,
    redirectUri: `${config.publicOrigin}${callbackPath}`,
    domains: config.allowedDomains,
    requireHostedDomain: config.oidc.requireHostedDomain,
    pictureHosts: config.oidc.pictureHosts,
    appClientIds: config.oidc.appClientIds ?? [],
  }),
  sessionKey: secrets.sessionKey,
  identityMasterKey: secrets.identityMasterKey,
  driveMasterKey: secrets.driveMasterKey,
  orgMasterKey: secrets.orgMasterKey,
  people,
  push:
    config.push && secrets.vapidPrivateKey
      ? new WebPushSender({ ...config.push, privateKey: secrets.vapidPrivateKey })
      : null,
  ...(config.services?.org && secrets.orgMasterKey
    ? {
        deviceNotices: orgDeviceNotifier({ orgUrl: config.services.org, orgMasterKey: secrets.orgMasterKey }),
        computerNotices: orgComputerNotifier({ orgUrl: config.services.org, orgMasterKey: secrets.orgMasterKey }),
        agentRinger: orgAgentCalls({ orgUrl: config.services.org, orgMasterKey: secrets.orgMasterKey }),
      }
    : {}),
});

gateway.server.listen(config.port, config.host, () => {
  process.stdout.write(
    `${brand.name} gateway is listening on ${config.host}:${config.port} for ${config.publicOrigin}\n`,
  );
});

const drainLimitMs = 25_000;

process.on("SIGINT", () => {
  gateway.close();
  process.exit(0);
});
process.on("SIGTERM", () => {
  void gateway.drain(drainLimitMs).then(() => process.exit(0));
});
