export const notarizationVariables = ["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"];

export function signsMacApp(platform, env) {
  return platform === "darwin" && Boolean(env.CSC_LINK) && Boolean(env.CSC_KEY_PASSWORD);
}

export function macSigningOptions({ platform, env, entitlements }) {
  if (!signsMacApp(platform, env)) return { hardenedRuntime: false, identity: null, notarize: false };
  const missing = notarizationVariables.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`The macOS app can be signed but not notarized: set ${missing.join(", ")}.`);
  }
  return {
    hardenedRuntime: true,
    entitlements,
    entitlementsInherit: entitlements,
    notarize: true,
  };
}
