export type ProjectScope = {
  projectId: string;
  connectorIds: string[] | null;
  memoryScope: "shared" | "project";
};

export type ProjectScopeLookup = (conversationId: string) => Promise<ProjectScope | null>;

export const noProjectScope: ProjectScopeLookup = async () => null;
