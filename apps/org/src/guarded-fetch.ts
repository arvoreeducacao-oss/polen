import type { LookupAddress, LookupOptions } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici";
import type { HostLookup } from "./upstream.ts";

export class AddressRefusedOnConnect extends Error {
  constructor() {
    super("address_refused_on_connect");
  }
}

export type AddressGuard = { lookup: HostLookup; refused: (address: string) => boolean };

function wantedFamily(options: LookupOptions): 0 | 4 | 6 {
  if (options.family === 4 || options.family === "IPv4") return 4;
  if (options.family === 6 || options.family === "IPv6") return 6;
  return 0;
}

export function guardedLookup(guard: AddressGuard): LookupFunction {
  return (hostname, options, callback) => {
    guard.lookup(hostname).then(
      (addresses) => {
        if (addresses.length === 0 || addresses.some((address) => isIP(address) === 0 || guard.refused(address))) {
          callback(new AddressRefusedOnConnect(), "", 0);
          return;
        }
        const family = wantedFamily(options);
        const entries: LookupAddress[] = addresses
          .map((address) => ({ address, family: isIP(address) }))
          .filter((entry) => family === 0 || entry.family === family);
        const first = entries[0];
        if (!first) {
          callback(Object.assign(new Error(`no address for ${hostname}`), { code: "ENOTFOUND" }), "", 0);
          return;
        }
        if (options.all) callback(null, entries);
        else callback(null, first.address, first.family);
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error(String(error)), "", 0);
      },
    );
  };
}

function targetOf(input: Parameters<typeof fetch>[0]): URL {
  if (input instanceof URL) return input;
  if (typeof input === "string") return new URL(input);
  throw new TypeError("guarded fetch takes a URL");
}

export function guardedFetch(guard: AddressGuard): typeof fetch {
  const dispatcher = new Agent({ connect: { lookup: guardedLookup(guard) } });
  const send = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const target = targetOf(input);
    const host = target.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) !== 0 && guard.refused(host)) throw new AddressRefusedOnConnect();
    const options = { ...init, redirect: "error", dispatcher } as unknown as UndiciRequestInit;
    return (await undiciFetch(target, options)) as unknown as Response;
  };
  return send as typeof fetch;
}
