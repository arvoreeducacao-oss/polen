const named = 2;

export function namedProjects(projects: readonly { name: string }[]): { names: string[]; more: number } {
  const names = projects.slice(0, named).map((project) => project.name);
  return { names, more: Math.max(0, projects.length - named) };
}
