const maxToolName = 64;

export function connectorPrefix(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
  return slug || "connector";
}

export function toolLabel(connector: string, tool: { name: string; title: string | null }): string {
  const title = tool.title?.trim() || tool.name.replace(/[_-]+/g, " ").trim();
  return `${connector} · ${title}`.slice(0, 200);
}

export function toolName(prefix: string, tool: string): string {
  const safe = tool.replace(/[^A-Za-z0-9_-]/g, "_");
  return `${prefix}__${safe}`.slice(0, maxToolName);
}
