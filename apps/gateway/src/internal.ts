import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { z } from "zod";
import {
  ComputerName,
  IdentityVerifier,
  computerHeaderValue,
  deriveComputerKey,
  identityHeaderValue,
  requestTarget,
} from "@polen/identity";

const bodyLimit = 16_384;

export function bodyDigest(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

export function readBody(request: IncomingMessage, limit = bodyLimit): Promise<string | null> {
  return new Promise((resolve) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > limit) {
        request.destroy();
        resolve(null);
      }
    });
    request.on("end", () => resolve(text));
    request.on("error", () => resolve(null));
  });
}

export function parseJson<T extends z.ZodType>(text: string | null, schema: T): z.infer<T> | null {
  if (text === null) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export type SignedComputerBody =
  { ok: true; computer: string; body: string } | { ok: false; status: 400 | 401; error: "unsigned" | "invalid_body" };

export function computerRequestReader(
  identityMasterKey: Buffer,
): (request: IncomingMessage, url: URL) => Promise<SignedComputerBody> {
  const verifiers = new Map<string, IdentityVerifier>();
  const verifierFor = (computer: string) => {
    let verifier = verifiers.get(computer);
    if (!verifier) {
      verifier = new IdentityVerifier({ key: deriveComputerKey(identityMasterKey, computer), computer });
      verifiers.set(computer, verifier);
    }
    return verifier;
  };
  return async (request, url) => {
    const computer = ComputerName.safeParse(computerHeaderValue((name) => request.headers[name]));
    const header = identityHeaderValue((name) => request.headers[name]);
    if (!computer.success || header === undefined) return { ok: false, status: 401, error: "unsigned" };
    const result = verifierFor(computer.data).verify({
      method: request.method ?? "POST",
      target: requestTarget(request.url ?? "/"),
      header,
    });
    if (!result.ok || result.claims.person !== null) return { ok: false, status: 401, error: "unsigned" };
    const body = await readBody(request);
    if (body === null || url.searchParams.get("sha256") !== bodyDigest(body)) {
      return { ok: false, status: 400, error: "invalid_body" };
    }
    return { ok: true, computer: computer.data, body };
  };
}
