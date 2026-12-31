import { randomBytes } from "node:crypto";
import { brand } from "@polen/shared/brand";

export const sandboxScriptHost = "https://cdn.jsdelivr.net";

export const sandboxBootstrap = `(() => {
  let worker = null;
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const data = event.data;
    if (worker === null) {
      if (!data || data.type !== "boot" || typeof data.worker !== "string") return;
      worker = new Worker(URL.createObjectURL(new Blob([data.worker], { type: "text/javascript" })));
      worker.onmessage = (message) => parent.postMessage(message.data, "*");
      worker.onerror = () => parent.postMessage({ type: "failed", reason: "crashed" }, "*");
      return;
    }
    if (!data || !Array.isArray(data.files)) return;
    worker.postMessage(data, data.files.map((file) => file.bytes));
  });
})();`;

export function sandboxPolicy(nonce: string, pythonOrigin: string | null = null): string {
  const host = pythonOrigin ?? sandboxScriptHost;
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' ${host} blob: 'unsafe-eval' 'wasm-unsafe-eval'`,
    "worker-src blob:",
    `connect-src ${host}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "sandbox allow-scripts",
  ].join("; ");
}

export function sandboxPage(pythonOrigin: string | null = null): Response {
  const nonce = randomBytes(16).toString("hex");
  const html = `<!doctype html><meta charset="utf-8"><title>${brand.name} analysis</title><script nonce="${nonce}">${sandboxBootstrap}</script>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": sandboxPolicy(nonce, pythonOrigin),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}
