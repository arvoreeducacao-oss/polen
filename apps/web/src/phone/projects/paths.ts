export const projectsPath = "/projects";

export function projectPath(id: string): string {
  return `${projectsPath}/${encodeURIComponent(id)}`;
}

export function projectInstructionsPath(id: string): string {
  return `${projectPath(id)}/instructions`;
}

export function projectFilesPath(id: string): string {
  return `${projectPath(id)}/files`;
}

export function projectDefaultsPath(id: string): string {
  return `${projectPath(id)}/defaults`;
}
