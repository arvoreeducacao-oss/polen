import { connectorSignInCallbackPath } from "@polen/shared";
import type { DesktopSigner } from "./client.ts";

const loopbackHosts = new Set(["127.0.0.1", "localhost"]);

export type SignInReturn = { redirectUrl: string; state: (nonce: string) => string };

export type ReturnThroughCompany = (redirectUrl: string) => SignInReturn | null;

export function returnThroughCompany(desktop: () => DesktopSigner | null): ReturnThroughCompany {
  return (redirectUrl) => {
    const signer = desktop();
    if (!signer || !URL.canParse(redirectUrl)) return null;
    const local = new URL(redirectUrl);
    if (local.protocol !== "http:" || !loopbackHosts.has(local.hostname) || !local.port) return null;
    if (local.pathname !== connectorSignInCallbackPath) return null;
    return {
      redirectUrl: new URL(connectorSignInCallbackPath, signer.origin).toString(),
      state: (nonce) => signer.returnState(Number(local.port), nonce),
    };
  };
}
