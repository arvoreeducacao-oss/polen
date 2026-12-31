const activeSheets = new Map<string, string>();

export function rememberActiveSheet(artifactId: string, sheetId: string): void {
  activeSheets.set(artifactId, sheetId);
}

export function activeSheetOf(artifactId: string): string | undefined {
  return activeSheets.get(artifactId);
}
