import { Hono } from "hono";
import { SavePastedSecretBody, SaveSecretBody, secretNamePattern } from "@polen/shared";
import { parseJson } from "../../../http/validation.ts";
import type { PastedSecrets } from "./pasted.ts";
import type { SecretPrompts } from "./prompts.ts";
import type { SecretVault } from "./vault.ts";

export function vaultRoutes(options: { vault: SecretVault; prompts: SecretPrompts; pasted?: PastedSecrets }): Hono {
  const { vault, prompts, pasted } = options;
  const app = new Hono();

  app.get("/", (c) => c.json({ secrets: vault.list() }));

  app.post("/requests/:approvalId", async (c) => {
    const body = await parseJson(c, SaveSecretBody);
    const secret = await prompts.save(c.req.param("approvalId"), body.value);
    if (!secret) return c.json({ error: "not_found" }, 404);
    return c.json({ secret });
  });

  app.get("/pasted", (c) => {
    const conversationId = c.req.query("conversationId") ?? "";
    return c.json({ pasted: pasted && conversationId ? pasted.list(conversationId) : [] });
  });

  app.post("/pasted/:id", async (c) => {
    if (!pasted) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, SavePastedSecretBody);
    const result = await pasted.save(c.req.param("id"), body.name);
    if ("error" in result) return c.json(result, result.error === "exists" ? 409 : 404);
    return c.json(result);
  });

  app.delete("/pasted/:id", (c) => {
    if (!pasted?.drop(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  app.put("/:name", async (c) => {
    const name = c.req.param("name");
    if (!secretNamePattern.test(name)) return c.json({ error: "invalid_name" }, 400);
    const body = await parseJson(c, SaveSecretBody);
    const secret = await vault.replace(name, body.value);
    if (!secret) return c.json({ error: "not_found" }, 404);
    return c.json({ secret });
  });

  app.delete("/:name", async (c) => {
    const name = c.req.param("name");
    if (!secretNamePattern.test(name)) return c.json({ error: "invalid_name" }, 400);
    if (!(await vault.remove(name))) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  return app;
}
