export interface AgentConversationDeps {
  personalAgentOwns: ((conversationId: string) => Promise<boolean>) | null;
  company: () => Promise<{ autonomous?: boolean } | null>;
}

export function agentConversation(deps: AgentConversationDeps) {
  return async (conversationId: string): Promise<boolean> => {
    if ((await deps.personalAgentOwns?.(conversationId)) === true) return true;
    return (await deps.company().catch(() => null))?.autonomous === true;
  };
}
