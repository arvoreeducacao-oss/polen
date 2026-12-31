import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type {
  CreateTaskBody,
  ProjectSummary,
  Task,
  TaskLocale,
  TaskRun,
  TaskTimeZoneBody,
  UpdateTaskBody,
} from "@polen/shared";
import { request } from "../../lib/api.ts";

const json = (body: unknown) => JSON.stringify(body);

export type ScheduledConversation = { conversationId: string; taskId: string; taskTitle: string };

export const taskKeys = {
  all: ["tasks"] as const,
  list: ["tasks", "list"] as const,
  runs: (id: string) => ["tasks", "runs", id] as const,
  conversations: ["tasks", "conversations"] as const,
  person: ["tasks", "person"] as const,
  projects: ["tasks", "projects"] as const,
};

export const taskApi = {
  list: () => request<{ tasks: Task[] }>("/api/tasks"),
  create: (body: CreateTaskBody) => request<{ task: Task }>("/api/tasks", { method: "POST", body: json(body) }),
  update: (id: string, body: UpdateTaskBody) =>
    request<{ task: Task }>(`/api/tasks/${id}`, { method: "PATCH", body: json(body) }),
  remove: (id: string) => request<{ ok: true }>(`/api/tasks/${id}`, { method: "DELETE" }),
  runNow: (id: string) => request<{ run: TaskRun }>(`/api/tasks/${id}/run`, { method: "POST" }),
  runs: (id: string) => request<{ runs: TaskRun[] }>(`/api/tasks/${id}/runs?limit=30`),
  conversations: () => request<{ conversations: ScheduledConversation[] }>("/api/tasks/conversations?limit=200"),
  person: () => request<{ timeZone: string; locale: TaskLocale }>("/api/tasks/time-zone"),
  savePerson: (body: TaskTimeZoneBody) =>
    request<{ timeZone: string; locale: TaskLocale }>("/api/tasks/time-zone", { method: "PUT", body: json(body) }),
  projects: () => request<{ projects: ProjectSummary[] }>("/api/projects"),
};

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function useTasks() {
  return useQuery({
    queryKey: taskKeys.list,
    queryFn: async () => (await taskApi.list()).tasks,
    refetchInterval: (query) =>
      query.state.data?.some(
        (task) => task.lastRun?.status === "running" || task.lastRun?.status === "waiting_approval",
      )
        ? 4_000
        : 30_000,
  });
}

export function useTaskRuns(id: string, enabled: boolean) {
  return useQuery({
    queryKey: taskKeys.runs(id),
    queryFn: async () => (await taskApi.runs(id)).runs,
    enabled,
    refetchInterval: enabled ? 10_000 : false,
  });
}

export function useScheduledConversations() {
  return useQuery({
    queryKey: taskKeys.conversations,
    queryFn: async () => (await taskApi.conversations()).conversations,
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
}

export function useTaskProjects() {
  return useQuery({ queryKey: taskKeys.projects, queryFn: async () => (await taskApi.projects()).projects });
}

export function useTaskChange<Input>(change: (input: Input) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => void client.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

export function useReportPerson(locale: TaskLocale) {
  useEffect(() => {
    const timeZone = browserTimeZone();
    let cancelled = false;
    void taskApi
      .person()
      .then((current) => {
        if (cancelled || (current.timeZone === timeZone && current.locale === locale)) return;
        return taskApi.savePerson({ timeZone, locale });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [locale]);
}
