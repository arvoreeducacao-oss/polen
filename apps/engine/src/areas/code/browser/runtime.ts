import { join } from "node:path";
import { translate } from "@polen/shared/i18n";
import type { ApprovalService } from "../../../approvals/service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { BrowserDriver } from "./driver.ts";
import { resolveTarget, type Lookup } from "../../../net/network-guard.ts";
import { startBrowserProxy, type BrowserProxy } from "./proxy.ts";
import { browserTool, type AddressVerdict, type BrowserApprovals } from "./tools.ts";

export type BrowserRuntime = {
  tool: ToolHandler;
  toolWith: (approvals: BrowserApprovals) => ToolHandler;
  live: () => Promise<BrowserDriver | null>;
  close: () => Promise<void>;
};

export function browserRuntime(options: {
  dataDir: string;
  approvals: ApprovalService;
  privateNeedsApproval: boolean;
  saveDownload: (conversationId: string, download: { name: string; path: string; size: number }) => Promise<string>;
  executablePath?: string;
  lookup?: Lookup;
  keepsProfile?: (conversationId: string) => Promise<boolean>;
}): BrowserRuntime {
  const privateHosts = new Set<string>();
  const key = (conversationId: string, host: string) => `${conversationId}\u0000${host.toLowerCase()}`;
  let proxy: Promise<BrowserProxy> | null = null;
  let driver: Promise<BrowserDriver> | null = null;

  const startProxy = () => {
    proxy ??= startBrowserProxy({
      allowPrivate: async (target) => privateHosts.has(key(target.client, target.host)),
      ...(options.lookup ? { lookup: options.lookup } : {}),
    });
    return proxy;
  };

  const getDriver = () => {
    driver ??= startProxy().then(
      (started) =>
        new BrowserDriver({
          browsersPath: join(options.dataDir, "browsers"),
          proxy: started,
          saveDownload: options.saveDownload,
          ...(options.keepsProfile
            ? {
                profileFor: async (conversationId: string) =>
                  (await options.keepsProfile?.(conversationId))
                    ? join(options.dataDir, "browsers", "agent-profile.json")
                    : null,
              }
            : {}),
          ...(options.executablePath ? { executablePath: options.executablePath } : {}),
        }),
    );
    return driver;
  };

  const admitWith =
    (approvals: BrowserApprovals) =>
    async (conversationId: string, url: URL, signal: AbortSignal): Promise<AddressVerdict> => {
      const target = await resolveTarget(url.hostname, options.lookup).catch(() => null);
      if (!target || target.public) return "allowed";
      if (!options.privateNeedsApproval) return "blocked";
      if (privateHosts.has(key(conversationId, target.host))) return "allowed";
      const params = { site: url.host };
      const decision = await approvals.request(
        {
          conversationId,
          messageId: null,
          kind: "network",
          title: translate("en", "code.browser.approval.private", params),
          message: { key: "code.browser.approval.private", params },
          detail: `${url.host} → ${target.address}`,
          source: "browser",
          scopeKey: `browser-private:${target.host.toLowerCase()}`,
          label: url.host,
        },
        signal,
      );
      if (decision === "deny") return "denied";
      privateHosts.add(key(conversationId, target.host));
      return "allowed";
    };

  return {
    tool: browserTool({ driver: getDriver, approvals: options.approvals, admit: admitWith(options.approvals) }),
    toolWith: (approvals) => browserTool({ driver: getDriver, approvals, admit: admitWith(approvals) }),
    live: async () => (driver ? await driver.catch(() => null) : null),
    close: async () => {
      const running = await driver?.catch(() => null);
      await running?.shutdown();
      await (await proxy?.catch(() => null))?.close();
    },
  };
}
