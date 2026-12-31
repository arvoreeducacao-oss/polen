const inlineImageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

export const fileSecurityPolicy = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'";

export function contentDisposition(mode: "inline" | "attachment", name: string | null): string {
  if (!name) return mode;
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function shownInline(mime: string): boolean {
  return inlineImageTypes.has(mime);
}

export function fileResponseHeaders(input: {
  mime: string;
  name: string | null;
  cache?: string;
}): Record<string, string> {
  const inline = shownInline(input.mime);
  return {
    "content-type": input.mime.startsWith("image/") ? input.mime : "application/octet-stream",
    "content-disposition": contentDisposition(inline ? "inline" : "attachment", input.name),
    "x-content-type-options": "nosniff",
    "content-security-policy": fileSecurityPolicy,
    ...(input.cache ? { "cache-control": input.cache } : {}),
  };
}
