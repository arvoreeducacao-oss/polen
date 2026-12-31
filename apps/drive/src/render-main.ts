import "@polen/shared/legacy-environment";
import { serve } from "@hono/node-server";
import { z } from "zod";
import { brand } from "@polen/shared/brand";
import { renderServerApp } from "./render-server.ts";
import { chromiumRenderer } from "./screen-render.ts";

const Env = z.object({
  POLEN_RENDER_HOST: z.string().default("0.0.0.0"),
  POLEN_RENDER_PORT: z.coerce.number().int().min(1).max(65535).default(8092),
  POLEN_RENDER_CHROMIUM: z.string().startsWith("/").optional(),
  POLEN_RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
});

const env = Env.parse(process.env);
const renderer = chromiumRenderer({
  concurrency: env.POLEN_RENDER_CONCURRENCY,
  ...(env.POLEN_RENDER_CHROMIUM ? { executablePath: env.POLEN_RENDER_CHROMIUM } : {}),
});

const server = serve(
  { fetch: renderServerApp(renderer).fetch, hostname: env.POLEN_RENDER_HOST, port: env.POLEN_RENDER_PORT },
  () => {
    process.stdout.write(
      `${brand.name} screen renderer is listening on ${env.POLEN_RENDER_HOST}:${env.POLEN_RENDER_PORT}\n`,
    );
  },
);

const shutdown = () => {
  server.close();
  void renderer.close().finally(() => process.exit(0));
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
