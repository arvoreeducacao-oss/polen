export function withSkill(text: string, name: string): string {
  const kept = text.trimEnd();
  return kept ? `${kept} /${name} ` : `/${name} `;
}
