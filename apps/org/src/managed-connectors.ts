import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  CompanyAgentAudience,
  HttpApiConfig,
  CompanyAudience,
  CompanyConnectorIdentity,
  CompanyConnectorWrites,
  ManagedConnectorTool,
  canUse,
  connectorCatalog,
  type AddManagedCompanyConnectorBody,
  type CompanyConnectorIdentity as Identity,
  type CompanyAgentPolicy,
  type CompanyConnectorWrites as Writes,
  type ManagedCompanyConnector,
  type ManagedConnectorToolKind,
  type ManagedConnectorOAuthClient,
  type ManagedConnectorOAuthClientInput,
  type MyCompany,
  type MyManagedConnector,
  type UpdateManagedCompanyConnectorBody,
} from "@polen/shared";
import { OrgFailure } from "./directory.ts";
import { httpApiListedTools } from "./managed-http-api.ts";
import { assertManagedAddress, managedAddressAllowed, managedAddressSafe } from "./managed-mcp.ts";
import {
  agentToolRules,
  companyKnownTools,
  companyToolRules,
  pinFirstListing,
  reviewedFrom,
  reviewedTools,
  reviewsByConnector,
  saveToolReview,
  type ReviewedFrom,
  type ToolReview,
} from "./managed-tool-reviews.ts";
import { addConnectorAddress, connectorAddressId } from "./policies.ts";
import { assertGroups } from "./rules.ts";
import { openSecret, sealSecret } from "./secret-box.ts";
import { assertPublicHttps, type HostLookup } from "./upstream.ts";

const ManagedRow = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().nullable(),
  catalog_id: z.string().nullable(),
  identity: CompanyConnectorIdentity,
  audience_claim: z.string().nullable(),
  audience: CompanyAudience,
  agent_ids: CompanyAgentAudience,
  kind: z.enum(["mcp", "http_api"]),
  http_api: HttpApiConfig.nullable(),
  has_secret: z.boolean(),
  oauth_client_id: z.string().nullable(),
  widget_url: z.string().nullable(),
  tools: z.array(ManagedConnectorTool).nullable(),
  tools_listed_at: z.coerce.date().nullable(),
  added_at: z.coerce.date(),
});
type ManagedRow = z.infer<typeof ManagedRow>;

const RuleRow = z.object({ connector_id: z.string(), tool_name: z.string(), writes: CompanyConnectorWrites });

const selectManaged = `SELECT id, name, url, catalog_id, identity, audience_claim, audience,
  COALESCE((SELECT jsonb_agg(ma.agent_id ORDER BY ma.agent_id) FROM org_managed_connector_agents ma
    WHERE ma.connector_id = org_managed_connectors.id), '[]'::jsonb) AS agent_ids, kind, http_api,
  secret_ciphertext IS NOT NULL AS has_secret, oauth_client_id, widget_url, tools, tools_listed_at, added_at
  FROM org_managed_connectors`;

function secretContext(id: string): string {
  return `managed-connector-secret:${id}`;
}

function oauthSecretContext(id: string): string {
  return `managed-connector-oauth-client:${id}`;
}

function sealedOAuthClient(
  secretKey: Buffer,
  id: string,
  client: ManagedConnectorOAuthClient | null | undefined,
): { clientId: string; ciphertext: Buffer; nonce: Buffer } | null {
  if (!client) return null;
  const sealed = sealSecret(secretKey, oauthSecretContext(id), client.clientSecret);
  return { clientId: client.clientId, ...sealed };
}

async function resolvedOAuthClient(
  sql: Sql,
  secretKey: Buffer,
  input: ManagedConnectorOAuthClientInput | null | undefined,
): Promise<ManagedConnectorOAuthClient | null | undefined> {
  if (!input || !("sameAs" in input)) return input;
  const copied = await managedConnectorOAuthClient(sql, secretKey, input.sameAs);
  if (!copied) throw new OrgFailure("invalid", 400);
  return copied;
}

function toManaged(
  row: ManagedRow,
  rules: Map<string, Writes>,
  reviews: ReadonlyMap<string, ToolReview>,
): ManagedCompanyConnector {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    catalogId: row.catalog_id,
    identity: row.identity,
    audienceClaim: row.audience_claim,
    audience: row.audience,
    agentIds: row.agent_ids,
    kind: row.kind,
    ...(row.http_api ? { httpApi: row.http_api } : {}),
    hasSecret: row.has_secret,
    oauthClientId: row.oauth_client_id,
    widgetUrl: row.widget_url,
    tools: row.tools,
    toolRules: Object.fromEntries(rules),
    ...reviewedTools(row.tools, reviews),
    toolsListedAt: row.tools_listed_at?.toISOString() ?? null,
    addedAt: row.added_at.toISOString(),
  };
}

async function rulesByConnector(sql: Sql): Promise<Map<string, Map<string, Writes>>> {
  const result = await sql.query(
    "SELECT connector_id, tool_name, writes FROM org_managed_connector_tool_rules ORDER BY tool_name",
  );
  const byConnector = new Map<string, Map<string, Writes>>();
  for (const raw of result.rows) {
    const row = RuleRow.parse(raw);
    const rules = byConnector.get(row.connector_id) ?? new Map<string, Writes>();
    rules.set(row.tool_name, row.writes);
    byConnector.set(row.connector_id, rules);
  }
  return byConnector;
}

export async function listManagedConnectors(sql: Sql): Promise<ManagedCompanyConnector[]> {
  const [result, rules, reviews] = await Promise.all([
    sql.query(`${selectManaged} ORDER BY added_at, id`),
    rulesByConnector(sql),
    reviewsByConnector(sql),
  ]);
  return result.rows.map((raw) => {
    const row = ManagedRow.parse(raw);
    return toManaged(row, rules.get(row.id) ?? new Map(), reviews.get(row.id) ?? new Map());
  });
}

export async function getManagedConnector(sql: Sql, id: string): Promise<ManagedCompanyConnector> {
  const found = (await listManagedConnectors(sql)).find((connector) => connector.id === id);
  if (!found) throw new OrgFailure("not_found", 404);
  return found;
}

async function setConnectorAgents(sql: Sql, id: string, agentIds: readonly string[]): Promise<void> {
  await sql.query("DELETE FROM org_managed_connector_agents WHERE connector_id = $1 AND NOT (agent_id = ANY($2))", [
    id,
    [...agentIds],
  ]);
  for (const agentId of agentIds) {
    await sql.query(
      "INSERT INTO org_managed_connector_agents (connector_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [id, agentId],
    );
  }
}

async function assertAgents(sql: Sql, agentIds: readonly string[], identity: Identity): Promise<void> {
  if (agentIds.length === 0) return;
  if (identity === "person") throw new OrgFailure("invalid", 400);
  const ids = [...new Set(agentIds)];
  const known = await sql.query("SELECT id FROM org_agents WHERE id = ANY($1)", [ids]);
  if (known.rows.length !== ids.length) throw new OrgFailure("invalid", 400);
}

function assertIdentityFits(identity: Identity, url: string | null, hasSecret: boolean, hasOAuthClient = false): void {
  if (identity === "shared" && !hasSecret) throw new OrgFailure("invalid", 400);
  if (hasOAuthClient && identity !== "person") throw new OrgFailure("invalid", 400);
  if (url && !managedAddressSafe(url)) throw new OrgFailure("invalid", 400);
  if (identity === "person") return;
  if (!url || !managedAddressAllowed(url)) throw new OrgFailure("invalid", 400);
}

function assertWidgetAddressFits(connector: ManagedCompanyConnector, identity: Identity, url: string): void {
  const signsIn = identity === "person" && connector.kind !== "http_api";
  if (!signsIn || !managedAddressAllowed(url)) throw new OrgFailure("invalid", 400);
}

type HttpApiInput = Extract<AddManagedCompanyConnectorBody, { source: "http_api" }>;

async function assertApiAddress(url: string, lookup: HostLookup): Promise<void> {
  try {
    await assertManagedAddress(url, lookup);
    await assertPublicHttps(url, lookup);
  } catch {
    throw new OrgFailure("invalid", 400);
  }
}

export async function addHttpApiConnector(
  sql: Sql,
  secretKey: Buffer,
  lookup: HostLookup,
  input: HttpApiInput,
  addedBy: string,
): Promise<ManagedCompanyConnector> {
  const baseUrl = new URL(input.baseUrl).toString().replace(/\/+$/, "");
  await assertApiAddress(baseUrl, lookup);
  const agentIds = [...new Set(input.agentIds)];
  await assertAgents(sql, agentIds, "polen");
  const id = `api-${randomBytes(8).toString("hex")}`;
  const { auth } = input;
  const secret = auth.kind === "bearer" ? auth.token : auth.kind === "header" ? auth.value : null;
  const sealed = secret ? sealSecret(secretKey, secretContext(id), secret) : null;
  const config: HttpApiConfig = {
    auth: auth.kind === "header" ? { kind: "header", header: auth.header } : { kind: auth.kind },
    operations: input.operations,
  };
  const tools = httpApiListedTools(config).map((tool) => ({
    name: tool.name,
    title: tool.title,
    readOnly: tool.readOnly,
    destructive: tool.destructive,
  }));
  await sql.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO org_managed_connectors
         (id, name, url, catalog_id, identity, audience_claim, audience, secret_ciphertext, secret_nonce, added_by,
          kind, http_api, tools, tools_listed_at)
       VALUES ($1, $2, $3, NULL, 'polen', NULL, $4, $5, $6, $7, 'http_api', $8, $9, now())`,
      [
        id,
        input.name,
        baseUrl,
        JSON.stringify({ everyone: false, groupIds: [] }),
        sealed?.ciphertext ?? null,
        sealed?.nonce ?? null,
        addedBy,
        JSON.stringify(config),
        JSON.stringify(tools),
      ],
    );
    await setConnectorAgents(tx, id, agentIds);
    await pinFirstListing(tx, id, tools);
  });
  return getManagedConnector(sql, id);
}

function assertHttpApiChange(current: ManagedCompanyConnector, change: UpdateManagedCompanyConnectorBody): void {
  const audienceUnchanged =
    change.audience === undefined || (!change.audience.everyone && change.audience.groupIds.length === 0);
  if (!audienceUnchanged) throw new OrgFailure("invalid", 400);
  if (change.identity !== undefined && change.identity !== "polen") throw new OrgFailure("invalid", 400);
  if (change.audienceClaim || change.oauthClient) throw new OrgFailure("invalid", 400);
  if (change.secret === null) throw new OrgFailure("invalid", 400);
  if (change.secret !== undefined && current.httpApi?.auth.kind === "none") throw new OrgFailure("invalid", 400);
}

export async function addManagedConnector(
  sql: Sql,
  secretKey: Buffer,
  input: Exclude<AddManagedCompanyConnectorBody, HttpApiInput>,
  addedBy: string,
): Promise<ManagedCompanyConnector> {
  await assertGroups(sql, input.audience);
  let id: string;
  let name: string;
  let url: string | null;
  let catalogId: string | null;
  let audienceClaim: string | null = null;
  if (input.source === "catalog") {
    const entry = connectorCatalog.find((item) => item.id === input.catalogId);
    if (!entry || entry.transport !== "http" || !entry.url) throw new OrgFailure("invalid", 400);
    id = entry.id;
    name = entry.name;
    url = new URL(entry.url).toString();
    catalogId = entry.id;
  } else {
    url = new URL(input.url).toString();
    id = connectorAddressId(url);
    name = input.name;
    catalogId = null;
    audienceClaim = input.audienceClaim ?? null;
  }
  const oauthClient = await resolvedOAuthClient(sql, secretKey, input.oauthClient);
  assertIdentityFits(input.identity, url, Boolean(input.secret), Boolean(oauthClient));
  const agentIds = [...new Set(input.agentIds ?? [])];
  await assertAgents(sql, agentIds, input.identity);
  const sealed = input.secret ? sealSecret(secretKey, secretContext(id), input.secret) : null;
  const oauth = sealedOAuthClient(secretKey, id, oauthClient);
  const inserted = await sql.query(
    `INSERT INTO org_managed_connectors
       (id, name, url, catalog_id, identity, audience_claim, audience, secret_ciphertext, secret_nonce, added_by,
        oauth_client_id, oauth_secret_ciphertext, oauth_secret_nonce)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [
      id,
      name,
      url,
      catalogId,
      input.identity,
      audienceClaim,
      JSON.stringify(input.audience),
      sealed?.ciphertext ?? null,
      sealed?.nonce ?? null,
      addedBy,
      oauth?.clientId ?? null,
      oauth?.ciphertext ?? null,
      oauth?.nonce ?? null,
    ],
  );
  if (inserted.rows.length === 0) throw new OrgFailure("conflict", 409);
  await setConnectorAgents(sql, id, agentIds);
  if (input.source === "url") {
    await addConnectorAddress(sql, { name, url }, addedBy);
    await sql.query(
      `INSERT INTO org_connector_rules (id, audience, writes) VALUES ($1, $2, 'ask')
       ON CONFLICT (id) DO UPDATE SET audience = EXCLUDED.audience`,
      [id, JSON.stringify(input.audience)],
    );
  }
  return getManagedConnector(sql, id);
}

export async function updateManagedConnector(
  sql: Sql,
  secretKey: Buffer,
  id: string,
  change: UpdateManagedCompanyConnectorBody,
): Promise<ManagedCompanyConnector> {
  const current = await getManagedConnector(sql, id);
  if (current.kind === "http_api") assertHttpApiChange(current, change);
  if (change.audience) await assertGroups(sql, change.audience);
  if (current.catalogId && (change.identity === "polen" || change.audienceClaim)) {
    throw new OrgFailure("invalid", 400);
  }
  const identity = change.identity ?? current.identity;
  const hasSecret = change.secret === undefined ? current.hasSecret : change.secret !== null;
  const hasOAuthClient =
    change.oauthClient === undefined ? Boolean(current.oauthClientId) : change.oauthClient !== null;
  if (current.kind !== "http_api") assertIdentityFits(identity, current.url, hasSecret, hasOAuthClient);
  if (change.widgetUrl) assertWidgetAddressFits(current, identity, change.widgetUrl);
  const keptWidgetUrl = identity === "person" ? (current.widgetUrl ?? null) : null;
  const widgetUrl = change.widgetUrl === undefined ? keptWidgetUrl : change.widgetUrl;
  const agentIds = [...new Set(change.agentIds ?? current.agentIds ?? [])];
  await assertAgents(sql, agentIds, identity);
  const oauth = sealedOAuthClient(secretKey, id, await resolvedOAuthClient(sql, secretKey, change.oauthClient));
  const audience = change.audience ?? current.audience;
  const audienceClaim = change.audienceClaim === undefined ? current.audienceClaim : change.audienceClaim;
  const sealed = change.secret ? sealSecret(secretKey, secretContext(id), change.secret) : null;
  await sql.transaction(async (tx) => {
    await tx.query(
      `UPDATE org_managed_connectors SET name = $2, identity = $3, audience_claim = $4, audience = $5,
         secret_ciphertext = CASE WHEN $6::boolean THEN secret_ciphertext ELSE $7::bytea END,
         secret_nonce = CASE WHEN $6::boolean THEN secret_nonce ELSE $8::bytea END,
         oauth_client_id = CASE WHEN $9::boolean THEN oauth_client_id ELSE $10::text END,
         oauth_secret_ciphertext = CASE WHEN $9::boolean THEN oauth_secret_ciphertext ELSE $11::bytea END,
         oauth_secret_nonce = CASE WHEN $9::boolean THEN oauth_secret_nonce ELSE $12::bytea END,
         widget_url = $13
       WHERE id = $1`,
      [
        id,
        change.name ?? current.name,
        identity,
        audienceClaim,
        JSON.stringify(audience),
        change.secret === undefined,
        sealed?.ciphertext ?? null,
        sealed?.nonce ?? null,
        change.oauthClient === undefined,
        oauth?.clientId ?? null,
        oauth?.ciphertext ?? null,
        oauth?.nonce ?? null,
        widgetUrl,
      ],
    );
    await setConnectorAgents(tx, id, agentIds);
    if (change.audience && !current.catalogId) {
      await tx.query("UPDATE org_connector_rules SET audience = $2 WHERE id = $1", [id, JSON.stringify(audience)]);
    }
  });
  return getManagedConnector(sql, id);
}

export async function removeManagedConnector(sql: Sql, id: string): Promise<ManagedCompanyConnector> {
  const current = await getManagedConnector(sql, id);
  await sql.query("DELETE FROM org_managed_connectors WHERE id = $1", [id]);
  return current;
}

export async function setManagedConnectorTools(
  sql: Sql,
  id: string,
  tools: readonly ManagedConnectorTool[],
): Promise<ManagedCompanyConnector> {
  await getManagedConnector(sql, id);
  const unique = [...new Map(tools.map((tool) => [tool.name, tool])).values()];
  await sql.transaction(async (tx) => {
    await tx.query("UPDATE org_managed_connectors SET tools = $2, tools_listed_at = now() WHERE id = $1", [
      id,
      JSON.stringify(unique),
    ]);
    await pinFirstListing(tx, id, unique);
  });
  return getManagedConnector(sql, id);
}

export async function reviewManagedConnectorTool(
  sql: Sql,
  id: string,
  toolName: string,
  kind: ManagedConnectorToolKind,
  reviewer: string,
): Promise<{ connector: ManagedCompanyConnector; from: ReviewedFrom }> {
  const current = await getManagedConnector(sql, id);
  const tool = current.tools?.find((item) => item.name === toolName);
  if (!tool) throw new OrgFailure("not_found", 404);
  const from = reviewedFrom(current, toolName);
  if (from === kind) return { connector: current, from };
  await saveToolReview(sql, id, tool, kind, reviewer);
  return { connector: await getManagedConnector(sql, id), from };
}

export async function setManagedConnectorToolRule(
  sql: Sql,
  id: string,
  toolName: string,
  writes: Writes,
): Promise<ManagedCompanyConnector> {
  const current = await getManagedConnector(sql, id);
  if (!current.tools?.some((tool) => tool.name === toolName)) throw new OrgFailure("not_found", 404);
  await sql.query(
    `INSERT INTO org_managed_connector_tool_rules (connector_id, tool_name, writes) VALUES ($1, $2, $3)
     ON CONFLICT (connector_id, tool_name) DO UPDATE SET writes = EXCLUDED.writes`,
    [id, toolName, writes],
  );
  return getManagedConnector(sql, id);
}

const SealedRow = z.object({
  secret_ciphertext: z.instanceof(Uint8Array),
  secret_nonce: z.instanceof(Uint8Array),
});

export async function managedConnectorSecret(sql: Sql, secretKey: Buffer, id: string): Promise<string | null> {
  const result = await sql.query(
    "SELECT secret_ciphertext, secret_nonce FROM org_managed_connectors WHERE id = $1 AND secret_ciphertext IS NOT NULL",
    [id],
  );
  if (!result.rows[0]) return null;
  const row = SealedRow.parse(result.rows[0]);
  return openSecret(secretKey, secretContext(id), {
    ciphertext: Buffer.from(row.secret_ciphertext),
    nonce: Buffer.from(row.secret_nonce),
  });
}

const SealedOAuthRow = z.object({
  oauth_client_id: z.string(),
  oauth_secret_ciphertext: z.instanceof(Uint8Array),
  oauth_secret_nonce: z.instanceof(Uint8Array),
});

export async function managedConnectorOAuthClient(
  sql: Sql,
  secretKey: Buffer,
  id: string,
): Promise<ManagedConnectorOAuthClient | null> {
  const result = await sql.query(
    `SELECT oauth_client_id, oauth_secret_ciphertext, oauth_secret_nonce FROM org_managed_connectors
     WHERE id = $1 AND oauth_client_id IS NOT NULL`,
    [id],
  );
  if (!result.rows[0]) return null;
  const row = SealedOAuthRow.parse(result.rows[0]);
  const clientSecret = openSecret(secretKey, oauthSecretContext(id), {
    ciphertext: Buffer.from(row.oauth_secret_ciphertext),
    nonce: Buffer.from(row.oauth_secret_nonce),
  });
  return { clientId: row.oauth_client_id, clientSecret };
}

export function reachesManaged(
  connector: ManagedCompanyConnector,
  groupIds: readonly string[],
  agentId: string | null,
): boolean {
  if (agentId === null) return canUse(connector.audience, groupIds);
  return connector.identity !== "person" && (connector.agentIds ?? []).includes(agentId);
}

export function usableManaged(connectors: readonly ManagedCompanyConnector[], groupIds: readonly string[]) {
  return usableManagedFor(connectors, groupIds, null);
}

export function usableManagedFor(
  connectors: readonly ManagedCompanyConnector[],
  groupIds: readonly string[],
  agentId: string | null,
) {
  return connectors.filter((connector) => reachesManaged(connector, groupIds, agentId));
}

export function myManagedConnector(
  connector: ManagedCompanyConnector,
  agentPolicy: CompanyAgentPolicy | null = null,
): MyManagedConnector {
  const known = companyKnownTools(connector);
  return {
    id: connector.id,
    name: connector.name,
    url: connector.url,
    catalogId: connector.catalogId,
    identity: connector.identity,
    tools: agentPolicy ? agentToolRules(connector, agentPolicy) : companyToolRules(connector),
    ...(known ? { toolsKnown: known } : {}),
    ...(connector.identity === "person" && connector.oauthClientId ? { oauthClientId: connector.oauthClientId } : {}),
    ...(connector.identity === "person" && connector.widgetUrl ? { feedsWidgets: true } : {}),
  };
}

export function identityAudience(connector: ManagedCompanyConnector): string | null {
  return connector.audienceClaim ?? connector.url;
}

export function withManagedConnectors(
  connectors: MyCompany["connectors"],
  managed: readonly ManagedCompanyConnector[],
  agentPolicy: CompanyAgentPolicy | null = null,
): MyCompany["connectors"] {
  const allowed = [...connectors.allowed];
  for (const connector of managed) {
    if (allowed.some((entry) => entry.id === connector.id)) continue;
    allowed.push({ id: connector.id, writes: "ask", ...(connector.catalogId ? {} : { url: connector.url }) });
  }
  return { ...connectors, allowed, managed: managed.map((connector) => myManagedConnector(connector, agentPolicy)) };
}
