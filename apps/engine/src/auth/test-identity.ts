import { randomBytes } from "node:crypto";
import { identityHeaders, requestTarget, signIdentity } from "@polen/identity";
import type { ServerConfig } from "../config.ts";

export type TestIdentity = {
  key: Buffer;
  server: ServerConfig;
  headers: (method: string, path: string) => Record<string, string>;
  anonymous: (method: string, path: string) => Record<string, string>;
};

export function testIdentity(publicOrigin = "http://127.0.0.1:4999"): TestIdentity {
  const key = randomBytes(32);
  const server: ServerConfig = { computer: "moss-test", owner: "ada@northwind.example.com", publicOrigin };
  const person = { sub: "northwind-ada", email: server.owner, name: "Ada" };
  const sign = (method: string, path: string, signed: typeof person | null) => ({
    ...identityHeaders(
      signIdentity({
        key,
        method,
        target: requestTarget(path),
        person: signed,
        computer: server.computer,
      }),
    ),
  });
  return {
    key,
    server,
    headers: (method, path) => sign(method, path, person),
    anonymous: (method, path) => sign(method, path, null),
  };
}
