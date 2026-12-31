import { z } from "zod";
import type { Sql } from "@polen/service";
import type { CompanySlackApp, PutCompanySlackAppBody } from "@polen/shared";
import { OrgFailure } from "./directory.ts";
import { openSecret, sealSecret } from "./secret-box.ts";

export const slackApiBase = "https://slack.com/api";

const checkTimeoutMs = 10_000;
const maxAnswerBytes = 64 * 1024;
const botTokenContext = "org_slack_app:bot_token";
const appTokenContext = "org_slack_app:app_token";

export type SlackWorkspace = { teamId: string; teamName: string; botUserId: string; botName: string };

export type SlackAppSecrets = {
  botToken: string;
  appToken: string;
  teamId: string;
  botUserId: string;
  updatedAt: string;
};

export type SlackAppDeps = { sql: Sql; secretKey: Buffer; fetch: typeof fetch };

const SlackId = z.string().regex(/^[A-Z0-9]{2,32}$/);
const SlackName = z.string().trim().min(1).max(200);

const BotTokenAnswer = z.object({
  ok: z.literal(true),
  team_id: SlackId,
  team: SlackName,
  user_id: SlackId,
  user: SlackName,
  bot_id: SlackId,
});

const AppTokenAnswer = z.object({ ok: z.literal(true), url: z.string().startsWith("wss://") });

const StatusRow = z.object({
  team_id: z.string(),
  team_name: z.string(),
  bot_user_id: z.string(),
  bot_name: z.string(),
  updated_at: z.coerce.date(),
});

const SecretRow = StatusRow.extend({
  bot_token_ciphertext: z.instanceof(Uint8Array),
  bot_token_nonce: z.instanceof(Uint8Array),
  app_token_ciphertext: z.instanceof(Uint8Array),
  app_token_nonce: z.instanceof(Uint8Array),
});

export const slackAppNotConfigured: CompanySlackApp = {
  configured: false,
  teamId: null,
  teamName: null,
  botUserId: null,
  botName: null,
  updatedAt: null,
};

function toStatus(row: z.infer<typeof StatusRow>): CompanySlackApp {
  return {
    configured: true,
    teamId: row.team_id,
    teamName: row.team_name,
    botUserId: row.bot_user_id,
    botName: row.bot_name,
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function readSlackAppStatus(sql: Sql): Promise<CompanySlackApp> {
  const result = await sql.query("SELECT team_id, team_name, bot_user_id, bot_name, updated_at FROM org_slack_app");
  const row = result.rows[0];
  return row ? toStatus(StatusRow.parse(row)) : slackAppNotConfigured;
}

export async function readSlackAppSecrets(sql: Sql, secretKey: Buffer): Promise<SlackAppSecrets | null> {
  const result = await sql.query(
    `SELECT team_id, team_name, bot_user_id, bot_name, updated_at, bot_token_ciphertext, bot_token_nonce,
       app_token_ciphertext, app_token_nonce FROM org_slack_app`,
  );
  if (!result.rows[0]) return null;
  const row = SecretRow.parse(result.rows[0]);
  return {
    botToken: openSecret(secretKey, botTokenContext, {
      ciphertext: Buffer.from(row.bot_token_ciphertext),
      nonce: Buffer.from(row.bot_token_nonce),
    }),
    appToken: openSecret(secretKey, appTokenContext, {
      ciphertext: Buffer.from(row.app_token_ciphertext),
      nonce: Buffer.from(row.app_token_nonce),
    }),
    teamId: row.team_id,
    botUserId: row.bot_user_id,
    updatedAt: row.updated_at.toISOString(),
  };
}

async function askSlack(fetchFn: typeof fetch, method: string, token: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(`${slackApiBase}/${method}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
      redirect: "error",
      signal: AbortSignal.timeout(checkTimeoutMs),
    });
  } catch {
    throw new OrgFailure("unavailable", 503);
  }
  if (response.status === 429 || response.status >= 500) throw new OrgFailure("unavailable", 503);
  const text = (await response.text().catch(() => "")).slice(0, maxAnswerBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new OrgFailure("unavailable", 503);
  }
}

export async function checkSlackTokens(fetchFn: typeof fetch, tokens: PutCompanySlackAppBody): Promise<SlackWorkspace> {
  const bot = BotTokenAnswer.safeParse(await askSlack(fetchFn, "auth.test", tokens.botToken));
  if (!bot.success) throw new OrgFailure("slack_bot_token_refused", 400);
  const app = AppTokenAnswer.safeParse(await askSlack(fetchFn, "apps.connections.open", tokens.appToken));
  if (!app.success) throw new OrgFailure("slack_app_token_refused", 400);
  return {
    teamId: bot.data.team_id,
    teamName: bot.data.team,
    botUserId: bot.data.user_id,
    botName: bot.data.user,
  };
}

export async function saveSlackApp(
  deps: SlackAppDeps,
  tokens: PutCompanySlackAppBody,
  personId: string,
): Promise<{ before: CompanySlackApp; after: CompanySlackApp }> {
  const workspace = await checkSlackTokens(deps.fetch, tokens);
  const bot = sealSecret(deps.secretKey, botTokenContext, tokens.botToken);
  const app = sealSecret(deps.secretKey, appTokenContext, tokens.appToken);
  const before = await readSlackAppStatus(deps.sql);
  await deps.sql.query(
    `INSERT INTO org_slack_app (id, bot_token_ciphertext, bot_token_nonce, app_token_ciphertext, app_token_nonce,
       team_id, team_name, bot_user_id, bot_name, updated_by, updated_at)
     VALUES (true, $1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (id) DO UPDATE SET bot_token_ciphertext = EXCLUDED.bot_token_ciphertext,
       bot_token_nonce = EXCLUDED.bot_token_nonce, app_token_ciphertext = EXCLUDED.app_token_ciphertext,
       app_token_nonce = EXCLUDED.app_token_nonce, team_id = EXCLUDED.team_id, team_name = EXCLUDED.team_name,
       bot_user_id = EXCLUDED.bot_user_id, bot_name = EXCLUDED.bot_name, updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [
      bot.ciphertext,
      bot.nonce,
      app.ciphertext,
      app.nonce,
      workspace.teamId,
      workspace.teamName,
      workspace.botUserId,
      workspace.botName,
      personId,
    ],
  );
  return { before, after: await readSlackAppStatus(deps.sql) };
}

export async function removeSlackApp(sql: Sql): Promise<CompanySlackApp> {
  const result = await sql.query(
    "DELETE FROM org_slack_app RETURNING team_id, team_name, bot_user_id, bot_name, updated_at",
  );
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  return toStatus(StatusRow.parse(result.rows[0]));
}
