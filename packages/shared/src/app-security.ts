export const profilePictureHosts = ["lh3.googleusercontent.com"] as const;
export const agentPictureHosts = ["avatars.slack-edge.com", "emoji.slack-edge.com"] as const;

export const agentVoiceSocketOrigin = "wss://generativelanguage.googleapis.com";

export const appContentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  [
    "img-src 'self' data: blob:",
    ...[...profilePictureHosts, ...agentPictureHosts].map((host) => `https://${host}`),
  ].join(" "),
  "font-src 'self' data:",
  `connect-src 'self' ${agentVoiceSocketOrigin}`,
  "frame-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

export const appFileTypes: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".zip": "application/zip",
  ".whl": "application/zip",
};
