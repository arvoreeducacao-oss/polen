import type { DeviceRef } from "@polen/identity/device";
import { deviceLabel } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import {
  agentSubject,
  isAppResourceUri,
  type CompanyAgentPolicy,
  type CompanyConnectorWrites,
  type ManagedCompanyConnector,
  type ManagedConnectorCallBody,
  type ManagedConnectorCallResult,
  type ManagedConnectorLiveTool,
  type ManagedConnectorResourceResult,
  type ManagedConnectorTool,
} from "@polen/shared";
import { recordEvent } from "./audit.ts";
import { auditSource, type OrgCaller } from "./auth.ts";
import { OrgFailure, groupsOf } from "./directory.ts";
import type { IdentityIssuer } from "./identity.ts";
import {
  getManagedConnector,
  identityAudience,
  managedConnectorSecret,
  reachesManaged,
  setManagedConnectorTools,
} from "./managed-connectors.ts";
import {
  ManagedAddressRefused,
  assertManagedAddress,
  callManagedTool,
  knownTool,
  listManagedTools,
  managedFetch,
  readManagedResource,
  type ListedTool,
  type ManagedServer,
} from "./managed-mcp.ts";
import { agentToolWrites, companyLiveTool, companyToolWrites, toolStanding } from "./managed-tool-reviews.ts";
import { agentById, agentPolicy } from "./agents.ts";
import { callHttpApi, httpApiFetch, httpApiHeaders, httpApiListedTools } from "./managed-http-api.ts";
import { UpstreamRefused, assertPublicHttps, type HostLookup } from "./upstream.ts";

export type ManagedCallDeps = {
  sql: Sql;
  secretKey: Buffer;
  identity: IdentityIssuer | null;
  lookup: HostLookup;
  apiFetch?: typeof fetch;
};

type ToolBackend = {
  list: () => Promise<ListedTool[]>;
  call: (name: string, args: Record<string, unknown>) => Promise<ManagedConnectorCallResult>;
};

function mcpBackend(server: ManagedServer): ToolBackend {
  return { list: () => listManagedTools(server), call: (name, args) => callManagedTool(server, name, args) };
}

async function httpApiBackend(deps: ManagedCallDeps, connector: ManagedCompanyConnector): Promise<ToolBackend> {
  const config = connector.httpApi;
  if (!config || !connector.url) throw new OrgFailure("not_found", 404);
  const baseUrl = connector.url;
  try {
    await assertManagedAddress(baseUrl, deps.lookup);
    await assertPublicHttps(baseUrl, deps.lookup);
  } catch (error) {
    if (error instanceof ManagedAddressRefused || error instanceof UpstreamRefused) {
      throw new OrgFailure("forbidden", 403);
    }
    throw new OrgFailure("unavailable", 503);
  }
  const secret =
    config.auth.kind === "none" ? null : await managedConnectorSecret(deps.sql, deps.secretKey, connector.id);
  if (config.auth.kind !== "none" && !secret) throw new OrgFailure("unavailable", 503);
  const headers = httpApiHeaders(config.auth, secret);
  const send = deps.apiFetch ?? httpApiFetch(deps.lookup);
  return {
    list: async () => httpApiListedTools(config),
    call: async (name, args) => {
      const operation = config.operations.find((item) => item.name === name);
      if (!operation) throw new OrgFailure("tool_not_allowed", 403);
      return callHttpApi({ baseUrl, operation, headers, args, fetch: send });
    },
  };
}

type Groups = { id: string; name: string }[];

function computerOf(device: DeviceRef): string | null {
  if (device.kind === "desktop") return deviceLabel(device);
  return device.kind === "computer" ? device.name : null;
}

async function checkedAddress(deps: ManagedCallDeps, address: string | null | undefined): Promise<URL> {
  if (!address) throw new OrgFailure("not_found", 404);
  try {
    return await assertManagedAddress(address, deps.lookup);
  } catch (error) {
    if (error instanceof ManagedAddressRefused) throw new OrgFailure("forbidden", 403);
    throw new OrgFailure("unavailable", 503);
  }
}

function callerToken(
  deps: ManagedCallDeps,
  connector: ManagedCompanyConnector,
  caller: OrgCaller,
  groups: Groups,
  url: URL,
): string {
  if (!deps.identity) throw new OrgFailure("unavailable", 503);
  return deps.identity.issue({
    audience: identityAudience(connector) ?? url.toString(),
    subject: caller.agentId ? agentSubject(caller.agentId) : caller.personId,
    email: caller.email,
    name: caller.name,
    groups,
    computer: computerOf(caller.device),
  }).token;
}

async function serverFor(
  deps: ManagedCallDeps,
  connector: ManagedCompanyConnector,
  caller: OrgCaller,
  groups: Groups,
): Promise<ManagedServer> {
  const url = await checkedAddress(deps, connector.url);
  if (connector.identity === "shared") {
    const secret = await managedConnectorSecret(deps.sql, deps.secretKey, connector.id);
    if (!secret) throw new OrgFailure("unavailable", 503);
    return { url, bearer: secret, fetch: managedFetch(deps.lookup) };
  }
  if (connector.identity !== "polen") throw new OrgFailure("not_found", 404);
  const bearer = callerToken(deps, connector, caller, groups, url);
  const serviceKey = connector.hasSecret ? await managedConnectorSecret(deps.sql, deps.secretKey, connector.id) : null;
  if (connector.hasSecret && !serviceKey) throw new OrgFailure("unavailable", 503);
  return { url, bearer, ...(serviceKey ? { serviceKey } : {}), fetch: managedFetch(deps.lookup) };
}

async function widgetBackend(
  deps: ManagedCallDeps,
  connector: ManagedCompanyConnector,
  caller: OrgCaller,
  groups: Groups,
): Promise<ToolBackend> {
  const url = await checkedAddress(deps, connector.widgetUrl);
  const bearer = callerToken(deps, connector, caller, groups, url);
  return mcpBackend({ url, bearer, fetch: managedFetch(deps.lookup) });
}

async function backendFor(
  deps: ManagedCallDeps,
  connector: ManagedCompanyConnector,
  caller: OrgCaller,
  groups: Groups,
): Promise<ToolBackend> {
  if (connector.kind === "http_api") return httpApiBackend(deps, connector);
  return mcpBackend(await serverFor(deps, connector, caller, groups));
}

async function listAndKeep(
  deps: ManagedCallDeps,
  connector: ManagedCompanyConnector,
  backend: ToolBackend,
): Promise<{ listed: ListedTool[]; connector: ManagedCompanyConnector }> {
  let listed: ListedTool[];
  try {
    listed = await backend.list();
  } catch {
    throw new OrgFailure("unavailable", 503);
  }
  const kept = await setManagedConnectorTools(deps.sql, connector.id, listed.map(knownTool));
  return { listed, connector: kept };
}

export async function refreshManagedTools(
  deps: ManagedCallDeps,
  id: string,
  admin: OrgCaller,
): Promise<ManagedCompanyConnector> {
  const connector = await getManagedConnector(deps.sql, id);
  if (connector.identity === "person") throw new OrgFailure("person_signs_in", 409);
  const groups = await groupsOf(deps.sql, admin.personId);
  return (await listAndKeep(deps, connector, await backendFor(deps, connector, admin, groups))).connector;
}

type ReachedConnector = { connector: ManagedCompanyConnector; groups: Groups; policy: CompanyAgentPolicy | null };

async function reachedConnector(deps: ManagedCallDeps, id: string, caller: OrgCaller): Promise<ReachedConnector> {
  const connector = await getManagedConnector(deps.sql, id);
  const agent = caller.agentId ? await agentById(deps.sql, caller.agentId) : null;
  if (caller.agentId && !agent) throw new OrgFailure("not_found", 404);
  const groups = await groupsOf(deps.sql, caller.personId);
  if (
    !reachesManaged(
      connector,
      groups.map((group) => group.id),
      caller.agentId,
    )
  )
    throw new OrgFailure("not_found", 404);
  return { connector, groups, policy: agent ? agentPolicy(agent) : null };
}

async function connectorForCaller(deps: ManagedCallDeps, id: string, caller: OrgCaller): Promise<ReachedConnector> {
  const reached = await reachedConnector(deps, id, caller);
  if (reached.connector.identity === "person") throw new OrgFailure("not_found", 404);
  return reached;
}

function toolRule(
  connector: ManagedCompanyConnector,
  tool: ManagedConnectorTool,
  policy: CompanyAgentPolicy | null,
): CompanyConnectorWrites {
  return policy ? agentToolWrites(connector, tool, policy) : companyToolWrites(connector, tool);
}

export async function liveManagedTools(
  deps: ManagedCallDeps,
  id: string,
  caller: OrgCaller,
): Promise<ManagedConnectorLiveTool[]> {
  const { connector, groups, policy } = await connectorForCaller(deps, id, caller);
  const kept = await listAndKeep(deps, connector, await backendFor(deps, connector, caller, groups));
  return kept.listed.map((tool) => companyLiveTool(kept.connector, tool, policy));
}

export type ManagedCallOutcome = "ok" | "error" | "refused";

export type ManagedCallOptions = {
  readsOnly?: boolean;
  records?: (outcome: ManagedCallOutcome) => boolean;
};

async function widgetToolReads(backend: ToolBackend, name: string): Promise<boolean> {
  try {
    return (await backend.list()).some((tool) => tool.name === name && tool.readOnly);
  } catch {
    throw new OrgFailure("unavailable", 503);
  }
}

export async function canFeedWidget(
  deps: ManagedCallDeps,
  id: string,
  caller: OrgCaller,
  name: string,
): Promise<boolean> {
  const { connector, groups } = await reachedConnector(deps, id, caller);
  if (connector.identity === "person") {
    return widgetToolReads(await widgetBackend(deps, connector, caller, groups), name);
  }
  return connector.tools?.some((tool) => tool.name === name) === true && toolStanding(connector, name) === "read";
}

function callRecorder(
  deps: ManagedCallDeps,
  connector: ManagedCompanyConnector,
  caller: OrgCaller,
  tool: string,
  records?: ManagedCallOptions["records"],
) {
  return async (writes: boolean, outcome: ManagedCallOutcome): Promise<void> => {
    if (records && !records(outcome)) return;
    await recordEvent(deps.sql, auditSource(caller), {
      action: "connector_tool_called",
      object: { kind: "managed_connector", id: connector.id, label: connector.name },
      detail: { tool, writes, outcome },
    });
  };
}

export async function readForWidget(
  deps: ManagedCallDeps,
  id: string,
  caller: OrgCaller,
  call: ManagedConnectorCallBody,
  records: (outcome: ManagedCallOutcome) => boolean,
): Promise<ManagedConnectorCallResult> {
  const { connector, groups } = await reachedConnector(deps, id, caller);
  if (connector.identity !== "person") {
    return callManagedConnector(deps, id, caller, call, { readsOnly: true, records });
  }
  const audit = callRecorder(deps, connector, caller, call.tool, records);
  try {
    const backend = await widgetBackend(deps, connector, caller, groups);
    if (!(await widgetToolReads(backend, call.tool))) throw new OrgFailure("tool_not_allowed", 403);
    const result = await backend.call(call.tool, call.arguments);
    await audit(false, result.isError ? "error" : "ok");
    return result;
  } catch (error) {
    const refused = error instanceof OrgFailure && (error.status === 403 || error.status === 404);
    await audit(false, refused ? "refused" : "error");
    throw error instanceof OrgFailure ? error : new OrgFailure("unavailable", 503);
  }
}

export async function callManagedConnector(
  deps: ManagedCallDeps,
  id: string,
  caller: OrgCaller,
  call: ManagedConnectorCallBody,
  options: ManagedCallOptions = {},
): Promise<ManagedConnectorCallResult> {
  const { connector, groups, policy } = await connectorForCaller(deps, id, caller);
  const audit = callRecorder(deps, connector, caller, call.tool, options.records);
  let backend: ToolBackend;
  try {
    backend = await backendFor(deps, connector, caller, groups);
  } catch (error) {
    await audit(false, error instanceof OrgFailure && error.status === 403 ? "refused" : "error");
    throw error;
  }
  let known = connector;
  let tool = known.tools?.find((item) => item.name === call.tool);
  if (!tool) {
    try {
      known = (await listAndKeep(deps, connector, backend)).connector;
    } catch (error) {
      await audit(false, "error");
      throw error;
    }
    tool = known.tools?.find((item) => item.name === call.tool);
  }
  const writes = tool ? toolStanding(known, tool.name) !== "read" : false;
  const rule = tool ? toolRule(known, tool, policy) : "never";
  if (rule === "never" || (options.readsOnly && writes)) {
    await audit(writes, "refused");
    throw new OrgFailure("tool_not_allowed", 403);
  }
  let result: ManagedConnectorCallResult;
  try {
    result = await backend.call(call.tool, call.arguments);
  } catch {
    await audit(writes, "error");
    throw new OrgFailure("unavailable", 503);
  }
  await audit(writes, result.isError ? "error" : "ok");
  return result;
}

const maxAuditedUriChars = 500;

type ResourceAccess = { allowed: boolean; tool: string | null };

function appResourceAccess(
  connector: ManagedCompanyConnector,
  listed: readonly ListedTool[],
  uri: string,
  policy: CompanyAgentPolicy | null,
): ResourceAccess {
  const withApp = listed.filter((tool) => tool.ui?.resourceUri);
  const open = (tool: ListedTool) => toolRule(connector, tool, policy) !== "never";
  const naming = withApp.filter((tool) => tool.ui?.resourceUri === uri);
  const [first] = naming;
  if (!first) return { allowed: withApp.some(open), tool: null };
  const allowed = naming.find(open);
  return { allowed: allowed !== undefined, tool: (allowed ?? first).name };
}

export async function readManagedConnectorResource(
  deps: ManagedCallDeps,
  id: string,
  caller: OrgCaller,
  uri: string,
): Promise<ManagedConnectorResourceResult> {
  const { connector, groups, policy } = await connectorForCaller(deps, id, caller);
  if (connector.kind === "http_api") throw new OrgFailure("not_found", 404);
  const audit = (tool: string | null, outcome: "ok" | "error" | "refused") =>
    recordEvent(deps.sql, auditSource(caller), {
      action: "connector_resource_read",
      object: { kind: "managed_connector", id: connector.id, label: connector.name },
      detail: { uri: uri.slice(0, maxAuditedUriChars), ...(tool ? { tool } : {}), outcome },
    });
  const refuse = async (tool: string | null): Promise<never> => {
    await audit(tool, "refused");
    throw new OrgFailure("resource_not_allowed", 403);
  };
  if (!isAppResourceUri(uri)) return refuse(null);
  let server: ManagedServer;
  try {
    server = await serverFor(deps, connector, caller, groups);
  } catch (error) {
    await audit(null, error instanceof OrgFailure && error.status === 403 ? "refused" : "error");
    throw error;
  }
  let kept: { listed: ListedTool[]; connector: ManagedCompanyConnector };
  try {
    kept = await listAndKeep(deps, connector, mcpBackend(server));
  } catch (error) {
    await audit(null, "error");
    throw error;
  }
  const access = appResourceAccess(kept.connector, kept.listed, uri, policy);
  if (!access.allowed) return refuse(access.tool);
  let contents: Record<string, unknown>[];
  try {
    contents = await readManagedResource(server, uri);
  } catch {
    await audit(access.tool, "error");
    throw new OrgFailure("unavailable", 503);
  }
  await audit(access.tool, "ok");
  return { contents };
}
