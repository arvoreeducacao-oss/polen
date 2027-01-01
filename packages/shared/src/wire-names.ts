export const requestMarkerHeader = "x-polen";
export const legacyRequestMarkerHeader = "x-moss";
export const requestMarkerValue = "1";

export const signInHeader = "x-polen-sign-in";
export const legacySignInHeader = "x-moss-sign-in";

export const answeredByHeader = "x-polen-answered-by";
export const answeredByGateway = "gateway";

type HeaderReader = (name: string) => string | string[] | null | undefined;

export function hasRequestMarker(read: HeaderReader): boolean {
  return read(requestMarkerHeader) === requestMarkerValue || read(legacyRequestMarkerHeader) === requestMarkerValue;
}

export function requestMarkerHeaders(): Record<string, string> {
  return { [requestMarkerHeader]: requestMarkerValue, [legacyRequestMarkerHeader]: requestMarkerValue };
}

export function signInHeaders(path: string): Record<string, string> {
  return { [signInHeader]: path, [legacySignInHeader]: path };
}

export function signInTarget(read: HeaderReader): string | null {
  const value = read(signInHeader) ?? read(legacySignInHeader);
  return typeof value === "string" ? value : null;
}

export function polenFrameMessage(data: unknown): unknown {
  if (typeof data !== "object" || data === null) return data;
  const type = (data as { type?: unknown }).type;
  if (typeof type !== "string" || !type.startsWith("moss:")) return data;
  return { ...data, type: `polen:${type.slice("moss:".length)}` };
}
