import { createHash } from "node:crypto";
import { computerHeaders, identityHeaders } from "@polen/identity";

export type GatewaySigner = (method: string, target: string) => { computer: string; header: string };

export type GatewayPostOptions = { gatewayUrl: string; sign: GatewaySigner; send?: typeof fetch };

export async function postToGateway(
  { gatewayUrl, sign, send = fetch }: GatewayPostOptions,
  path: string,
  payload: unknown,
  timeoutMs = 5000,
): Promise<Response> {
  const body = JSON.stringify(payload);
  const target = `${path}?sha256=${createHash("sha256").update(body).digest("hex")}`;
  const signed = sign("POST", target);
  return send(`${gatewayUrl}${target}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...computerHeaders(signed.computer),
      ...identityHeaders(signed.header),
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
}
