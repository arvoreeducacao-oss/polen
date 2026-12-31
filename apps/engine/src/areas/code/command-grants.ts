import { createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { CommandGrant, CommandGrantName, ForgetCommandGrants } from "@polen/shared";
import type { ChatRepository } from "../../chat/repository.ts";
import { parseJson } from "../../http/validation.ts";
import type { SettingsService } from "../../settings/service.ts";
import type { StandingRules } from "../../approvals/service.ts";
import type { StandingGrants } from "./gate.ts";
import type { StandingGrant } from "./policy.ts";

export const commandGrantsKey = "command_grants";
const SavedGrants = z.object({ grants: z.array(z.unknown()).catch([]).default([]) });
const rememberedGrants = 200;
const grantNameLimit = 320;
const grantDigestChars = 32;

export function grantNameFor(scope: string): string {
  if (CommandGrantName.safeParse(scope).success) return scope;
  const digest = createHash("sha256").update(scope).digest("hex").slice(0, grantDigestChars);
  const readable = [...scope]
    .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return `${readable.slice(0, grantNameLimit - grantDigestChars - 2)} #${digest}`;
}

type GrantsStore = {
  settings: Pick<SettingsService, "read" | "write">;
  repository: Pick<ChatRepository, "getConversation">;
};

export function commandGrants(context: GrantsStore): StandingGrants &
  StandingRules & {
    saved: () => Promise<CommandGrant[]>;
    save: (list: CommandGrant[]) => Promise<void>;
  } {
  const saved = async () =>
    (await context.settings.read(commandGrantsKey, SavedGrants)).grants.flatMap((entry) => {
      const parsed = CommandGrant.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    });
  const save = (list: CommandGrant[]) => context.settings.write(commandGrantsKey, { grants: list });
  const keep = async (added: CommandGrant[]) => {
    const names = new Set(added.map((entry) => entry.grant));
    const rest = (await saved()).filter((entry) => !names.has(entry.grant));
    await save([...added, ...rest].slice(0, rememberedGrants));
  };
  const titleOf = async (conversationId: string) =>
    (await context.repository.getConversation(conversationId).catch(() => null))?.title ?? null;
  return {
    saved,
    save,
    list: async () => (await saved()).map((entry) => entry.grant as StandingGrant),
    add: async (grants, conversationId) => {
      const conversationTitle = await titleOf(conversationId);
      const at = new Date().toISOString();
      await keep(grants.map((grant) => ({ grant, conversationTitle, at })));
    },
    has: async (grant) => {
      const name = grantNameFor(grant);
      return (await saved()).some((entry) => entry.grant === name);
    },
    remember: async (grant, label, kind, conversationId) => {
      const conversationTitle = await titleOf(conversationId);
      const at = new Date().toISOString();
      await keep([{ grant: grantNameFor(grant), label: label.slice(0, 300), kind, conversationTitle, at }]);
    },
  };
}

export function commandGrantsRoutes(store: ReturnType<typeof commandGrants>): Hono {
  const routes = new Hono();
  routes.get("/", async (c) => c.json({ grants: await store.saved() }));
  routes.delete("/", async (c) => {
    const body = await parseJson(c, ForgetCommandGrants);
    const kept = "all" in body ? [] : (await store.saved()).filter((entry) => entry.grant !== body.grant);
    await store.save(kept);
    return c.json({ grants: kept });
  });
  return routes;
}
