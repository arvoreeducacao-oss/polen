import { ApiError, request } from "./api.ts";
import { NewLinkedBrowser, browserExtensionId, gatewayBrowsersPath } from "@polen/shared";

type ExtensionAnswer = Record<string, unknown>;

type ExtensionRuntime = {
  sendMessage?: (id: string, message: unknown, callback: (answer: unknown) => void) => void;
  lastError?: { message?: string };
};

export type BrowserAgent = { userAgent: string; mobile: boolean };

export type LinkPhase = "missing" | "confirm" | "connecting";
export type LinkOutcome = "linked" | "declined" | "full" | "failed" | "cancelled";

const statusTimeoutMs = 3_000;
const finishTimeoutMs = 10_000;
const missingPollMs = 1_500;
const resumeKey = "polen.browserLink.resume";
const pageBridgeMark = "data-polen-extension";

function extensionRuntime(): ExtensionRuntime | null {
  const runtime = (globalThis as { chrome?: { runtime?: ExtensionRuntime } }).chrome?.runtime;
  return typeof runtime?.sendMessage === "function" ? runtime : null;
}

function currentAgent(): BrowserAgent {
  const navigatorLike = globalThis.navigator as (Navigator & { userAgentData?: { mobile?: boolean } }) | undefined;
  return { userAgent: navigatorLike?.userAgent ?? "", mobile: navigatorLike?.userAgentData?.mobile === true };
}

export function browserCanLink(agent: BrowserAgent = currentAgent()): boolean {
  if (agent.mobile || /Android|iPhone|iPad|Mobile|Electron\//.test(agent.userAgent)) return false;
  return /\bChrome\/\d+/.test(agent.userAgent);
}

export function browserFamily(label: string | null): string {
  const match = label ? /^([A-Za-z][\w ]*?)\/\d/.exec(label) : null;
  return match?.[1] ?? "Chrome";
}

export function systemName(agent: BrowserAgent = currentAgent()): string | null {
  if (/CrOS/.test(agent.userAgent)) return "ChromeOS";
  if (/Macintosh|Mac OS X/.test(agent.userAgent)) return "Mac";
  if (/Windows/.test(agent.userAgent)) return "Windows";
  if (/Linux/.test(agent.userAgent)) return "Linux";
  return null;
}

export function browserIdOf(device: string | null): string | null {
  const match = device ? /^(brw_[a-z0-9]{16})_/.exec(device) : null;
  return match?.[1] ?? null;
}

type PageAnswer = { polenExtension?: unknown; id?: unknown; answer?: unknown } | null;

function pageBridge(): Window | null {
  const page = globalThis.window;
  if (!page?.document?.documentElement?.hasAttribute(pageBridgeMark)) return null;
  return page;
}

function askThroughPage(page: Window, message: Record<string, unknown>, timeoutMs: number | null) {
  const id = globalThis.crypto.randomUUID();
  const origin = page.location.origin;
  return new Promise<ExtensionAnswer | null>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (answer: ExtensionAnswer | null) => {
      if (timer) clearTimeout(timer);
      page.removeEventListener("message", heard);
      resolve(answer);
    };
    function heard(event: MessageEvent) {
      if (event.source !== page || event.origin !== origin) return;
      const data = event.data as PageAnswer;
      if (data?.polenExtension !== "answer" || data.id !== id) return;
      settle(data.answer && typeof data.answer === "object" ? (data.answer as ExtensionAnswer) : null);
    }
    page.addEventListener("message", heard);
    if (timeoutMs !== null) timer = setTimeout(() => settle(null), timeoutMs);
    page.postMessage({ polenExtension: "ask", id, message }, origin);
  });
}

function askExtension(message: Record<string, unknown>, timeoutMs: number | null): Promise<ExtensionAnswer | null> {
  const runtime = extensionRuntime();
  if (!runtime?.sendMessage) {
    const page = pageBridge();
    return page ? askThroughPage(page, message, timeoutMs) : Promise.resolve(null);
  }
  const send = runtime.sendMessage;
  return new Promise((resolve) => {
    const timer = timeoutMs === null ? null : setTimeout(() => resolve(null), timeoutMs);
    const settle = (answer: ExtensionAnswer | null) => {
      if (timer) clearTimeout(timer);
      resolve(answer);
    };
    try {
      send(browserExtensionId, message, (answer) => {
        const failed = runtime.lastError;
        settle(failed || !answer || typeof answer !== "object" ? null : (answer as ExtensionAnswer));
      });
    } catch {
      settle(null);
    }
  });
}

export async function extensionStatus(): Promise<{ device: string | null } | null> {
  const answer = await askExtension({ t: "link.status" }, statusTimeoutMs);
  if (answer?.ok !== true) return null;
  return { device: typeof answer.device === "string" ? answer.device : null };
}

export async function forgetThisBrowser(): Promise<void> {
  await askExtension({ t: "link.forget" }, statusTimeoutMs);
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export async function linkThisBrowser(options: {
  name: (browser: string | null) => string;
  onPhase: (phase: LinkPhase) => void;
  openStore: () => void;
  signal: AbortSignal;
  pollMs?: number;
}): Promise<LinkOutcome> {
  const { signal } = options;
  let status = await extensionStatus();
  if (!status) {
    options.onPhase("missing");
    options.openStore();
    while (!status) {
      await pause(options.pollMs ?? missingPollMs, signal);
      if (signal.aborted) return "cancelled";
      status = await extensionStatus();
    }
  }
  if (signal.aborted) return "cancelled";
  options.onPhase("confirm");
  const begun = await askExtension({ t: "link.begin" }, null);
  if (signal.aborted) return "cancelled";
  if (begun?.ok !== true) return begun?.error === "declined" ? "declined" : "failed";
  options.onPhase("connecting");
  let created: NewLinkedBrowser;
  try {
    const answer = await request<unknown>(gatewayBrowsersPath, {
      method: "POST",
      body: JSON.stringify({
        name: options.name(typeof begun.browser === "string" ? begun.browser : null),
        publicKey: begun.publicKey,
      }),
    });
    created = NewLinkedBrowser.parse(answer);
  } catch (error) {
    return error instanceof ApiError && error.status === 409 ? "full" : "failed";
  }
  const finished = await askExtension({ t: "link.finish", device: created.device, url: created.url }, finishTimeoutMs);
  return finished?.ok === true ? "linked" : "failed";
}

export function rememberLinkResume(id: string): void {
  try {
    globalThis.sessionStorage?.setItem(resumeKey, id);
  } catch {
    return;
  }
}

export function takeLinkResume(id: string): boolean {
  try {
    if (globalThis.sessionStorage?.getItem(resumeKey) !== id) return false;
    globalThis.sessionStorage.removeItem(resumeKey);
    return true;
  } catch {
    return false;
  }
}
