import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Preferences } from "./api.ts";

export const keys = {
  me: ["me"] as const,
  connections: ["connections"] as const,
  models: ["models"] as const,
  newChatModel: ["models", "new-chat"] as const,
  plans: ["plans"] as const,
  conversations: (scope: string) => ["conversations", scope] as const,
  conversation: (id: string) => ["conversation", id] as const,
  preferences: ["preferences"] as const,
};

export function useModels() {
  return useQuery({ queryKey: keys.models, queryFn: api.models, staleTime: 30_000 });
}

export function useNewChatModel() {
  return useQuery({
    queryKey: keys.newChatModel,
    queryFn: async () => (await api.models()).newChat ?? null,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useConnections() {
  return useQuery({ queryKey: keys.connections, queryFn: async () => (await api.connections()).connections });
}

export function usePlans() {
  return useQuery({ queryKey: keys.plans, queryFn: async () => (await api.detectPlans()).plans, staleTime: 60_000 });
}

export function useRecentConversations() {
  return useQuery({
    queryKey: keys.conversations("recent"),
    queryFn: async () => (await api.conversations({ limit: 40 })).conversations,
  });
}

export const listedChatsLimit = 200;

const workingChatsMs = 4_000;

export function useListedConversations() {
  return useQuery({
    queryKey: keys.conversations("listed"),
    queryFn: async () => (await api.conversations({ limit: listedChatsLimit })).conversations,
  });
}

export function useChatsAtAGlance(limit: number, enabled = true) {
  return useQuery({
    queryKey: [...keys.conversations("recent"), "glance", limit] as const,
    queryFn: async () => (await api.conversationsAtAGlance(limit)).conversations,
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.data?.some((chat) => chat.glance?.running) ? workingChatsMs : false),
  });
}

export function usePreferences() {
  return useQuery({ queryKey: keys.preferences, queryFn: async () => (await api.preferences()).preferences });
}

export function useSavePreferences() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Preferences>) => api.savePreferences(patch),
    onSuccess: (result) => client.setQueryData(keys.preferences, result.preferences),
  });
}

export function useRefreshAi() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: keys.connections });
    void client.invalidateQueries({ queryKey: keys.models });
    void client.invalidateQueries({ queryKey: keys.plans });
  };
}
