import { Hono } from "hono";
import { companySkillPackagesPath, maxCompanySkillPackageRequestBytes, myPhoneWidgetsPath } from "@polen/shared";
import { fileSecurityPolicy } from "../http/file-headers.ts";
import { deviceRevoked, revokedAnswer } from "./revoked.ts";
import { deviceHeaders } from "@polen/identity/device";

export type OrgSigner = (method: string, target: string, body: string | Uint8Array) => string;

export const companyApiPath = "/api/company";
export const orgApiPrefix = "/org/api";
export const maxCompanyRequestBytes = 1_000_000;

const answerHeaders = ["content-type", "content-disposition"] as const;

function forwarded(method: string, path: string): boolean {
  if (path === myPhoneWidgetsPath) return method === "GET";
  return (
    path === "/me" ||
    path === "/me/connector-requests" ||
    path === "/me/notifications" ||
    path === "/me/agents" ||
    path === "/me/fonts" ||
    path.startsWith("/me/agents/") ||
    path.startsWith("/me/skills/") ||
    path.startsWith(`${myPhoneWidgetsPath}/`) ||
    path.startsWith("/admin/")
  );
}

const multipartType = /^multipart\/form-data;\s*boundary=[^\s;]{1,200}$/i;

function isSkillPackage(path: string): boolean {
  return path === companySkillPackagesPath || path.startsWith(`${companySkillPackagesPath}/`);
}

export type OrgUpstream = { base: string; sign: OrgSigner };

export function cloudOrgUpstream(orgUrl: string | null, sign: OrgSigner | null): OrgUpstream | null {
  return orgUrl && sign ? { base: new URL(orgUrl).origin, sign } : null;
}

export function desktopOrgUpstream(signer: { origin: string; sign: OrgSigner } | null): OrgUpstream | null {
  return signer ? { base: `${new URL(signer.origin).origin}/gateway`, sign: signer.sign } : null;
}

export type CompanyForwardOptions = {
  upstream: () => OrgUpstream | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
  onRevoked?: () => void;
  onChanged?: () => void;
};

export function companyForwardRoutes(options: CompanyForwardOptions): Hono {
  const app = new Hono();
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;

  app.all("*", async (c) => {
    const upstream = options.upstream();
    if (!upstream) return c.json({ error: "no_company" }, 404);
    const url = new URL(c.req.url);
    const index = url.pathname.indexOf(companyApiPath);
    const rest = index < 0 ? "" : url.pathname.slice(index + companyApiPath.length);
    const method = c.req.method;
    if (!forwarded(method, rest)) return c.json({ error: "not_found" }, 404);
    const skillPackage = isSkillPackage(rest);
    const limit = skillPackage ? maxCompanySkillPackageRequestBytes : maxCompanyRequestBytes;
    if (Number(c.req.header("content-length") ?? "0") > limit) return c.json({ error: "invalid" }, 413);
    const body = method === "GET" || method === "HEAD" ? new Uint8Array() : new Uint8Array(await c.req.arrayBuffer());
    if (body.byteLength > limit) return c.json({ error: "invalid" }, 413);
    const sentType = c.req.header("content-type") ?? "";
    const contentType = skillPackage && multipartType.test(sentType) ? sentType : "application/json";
    const target = `${orgApiPrefix}${rest}${url.search}`;
    let signature: string;
    try {
      signature = upstream.sign(method, target, body);
    } catch {
      return c.json({ error: "no_company" }, 404);
    }
    let answer: Response;
    try {
      answer = await fetchImpl(`${upstream.base}${target}`, {
        method,
        headers: {
          ...deviceHeaders(signature),
          ...(body.byteLength > 0 ? { "content-type": contentType } : {}),
        },
        ...(body.byteLength > 0 ? { body } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
    if (answer.status === 401) {
      const revoked = await revokedAnswer(answer);
      await answer.body?.cancel();
      if (!revoked) return c.json({ error: "unavailable" }, 503);
      options.onRevoked?.();
      return c.json({ error: deviceRevoked }, 403);
    }
    if (method !== "GET" && method !== "HEAD" && answer.ok) options.onChanged?.();
    const headers = new Headers({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": fileSecurityPolicy,
    });
    for (const name of answerHeaders) {
      const value = answer.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(answer.status === 204 ? null : answer.body, { status: answer.status, headers });
  });

  return app;
}
