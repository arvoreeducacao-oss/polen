export const bridgeServerName = "polen";
export const legacyBridgeServerName = "moss";
export const bridgeToolPrefix = `mcp__${bridgeServerName}__`;
export const legacyBridgeToolPrefix = `mcp__${legacyBridgeServerName}__`;
export const bridgeToolPermission = `mcp__${bridgeServerName}`;

export function isBridgeTool(name: string): boolean {
  return name.startsWith(bridgeToolPrefix) || name.startsWith(legacyBridgeToolPrefix);
}

export function bridgeToolName(name: string): string {
  if (name.startsWith(bridgeToolPrefix)) return name.slice(bridgeToolPrefix.length);
  if (name.startsWith(legacyBridgeToolPrefix)) return name.slice(legacyBridgeToolPrefix.length);
  return name;
}
