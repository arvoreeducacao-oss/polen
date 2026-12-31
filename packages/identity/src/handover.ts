import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { identityHeaders, signIdentity } from "./index.ts";

export const slotNonceHeader = "x-polen-slot-nonce";
export const slotProofHeader = "x-polen-slot-proof";

const slotNonce = /^[A-Za-z0-9_-]{16,64}$/;

export function deriveSlotKey(computerKey: Buffer): Buffer {
  return createHmac("sha256", computerKey).update("polen-slot-key.v1").digest();
}

export function isSlotNonce(value: unknown): value is string {
  return typeof value === "string" && slotNonce.test(value);
}

export function slotProof(input: { key: Buffer; nonce: string; status: number; body: string }): string {
  return createHmac("sha256", input.key)
    .update(`polen-slot-proof.v1\n${input.nonce}\n${input.status}\n${input.body}`)
    .digest("base64url");
}

function sameProof(given: string | null, expected: string): boolean {
  const left = Buffer.from(given ?? "");
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export type SlotAnswer = { status: number; body: unknown };

export async function callSlot(input: {
  origin: URL | string;
  method: "GET" | "POST";
  path: string;
  key: Buffer;
  computer: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}): Promise<SlotAnswer | null> {
  const nonce = randomBytes(18).toString("base64url");
  const signed = signIdentity({
    key: input.key,
    method: input.method,
    target: input.path,
    person: null,
    computer: input.computer,
  });
  try {
    const answer = await (input.fetch ?? fetch)(new URL(input.path, input.origin), {
      method: input.method,
      headers: { ...identityHeaders(signed), [slotNonceHeader]: nonce },
      redirect: "manual",
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    const body = await answer.text();
    const expected = slotProof({ key: input.key, nonce, status: answer.status, body });
    if (!sameProof(answer.headers.get(slotProofHeader), expected)) return null;
    return { status: answer.status, body: JSON.parse(body) };
  } catch {
    return null;
  }
}
