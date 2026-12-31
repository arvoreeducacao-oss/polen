import { AsyncLocalStorage } from "node:async_hooks";
import type { MiddlewareHandler } from "hono";
import { appHostHeader, legacyAppHostHeader, readAppHostHeader, type AppDesktopHost } from "@polen/shared";

export class RequestDesktop {
  private readonly storage = new AsyncLocalStorage<AppDesktopHost>();

  middleware(): MiddlewareHandler {
    return (c, next) => {
      const desktop = readAppHostHeader(c.req.header(appHostHeader) ?? c.req.header(legacyAppHostHeader));
      return desktop ? this.storage.run(desktop, next) : next();
    };
  }

  current(): AppDesktopHost | null {
    return this.storage.getStore() ?? null;
  }
}
