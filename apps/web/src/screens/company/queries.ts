import { useQuery } from "@tanstack/react-query";
import {
  companyApi,
  companyKeys,
  type ChatFilter,
  type DeviceFilter,
  type EventFilter,
  type PeopleFilter,
} from "./api.ts";

export function useCompanyMe() {
  return useQuery({ queryKey: companyKeys.me, queryFn: companyApi.me, retry: false, staleTime: 60_000 });
}

export function usePeople(filter: PeopleFilter) {
  return useQuery({ queryKey: companyKeys.people(filter), queryFn: () => companyApi.people(filter) });
}

export function useGroups() {
  return useQuery({ queryKey: companyKeys.groups, queryFn: companyApi.groups, staleTime: 30_000 });
}

export function useGroupMembers(groupId: string) {
  return useQuery({ queryKey: companyKeys.members(groupId), queryFn: () => companyApi.groupMembers(groupId) });
}

export function useCompanyConnections(enabled = true) {
  return useQuery({ queryKey: companyKeys.connections, queryFn: companyApi.connections, enabled });
}

export function useModelRules() {
  return useQuery({ queryKey: companyKeys.models, queryFn: companyApi.modelRules });
}

export function useSlackApp() {
  return useQuery({ queryKey: companyKeys.slackApp, queryFn: companyApi.slackApp });
}

export function useAiTasks() {
  return useQuery({ queryKey: companyKeys.aiTasks, queryFn: companyApi.aiTasks });
}

export function useSpendLimits() {
  return useQuery({ queryKey: companyKeys.limits, queryFn: companyApi.limits });
}

export function useUsage(month: string) {
  return useQuery({ queryKey: companyKeys.usage(month), queryFn: () => companyApi.usage(month) });
}

export function useChatAudit(filter: ChatFilter) {
  return useQuery({ queryKey: companyKeys.chats(filter), queryFn: () => companyApi.chats(filter) });
}

export function useChatDetail(entryId: string) {
  return useQuery({ queryKey: companyKeys.chat(entryId), queryFn: () => companyApi.chat(entryId), retry: false });
}

export function useAuditEvents(filter: EventFilter) {
  return useQuery({ queryKey: companyKeys.events(filter), queryFn: () => companyApi.events(filter) });
}

export function usePolicies() {
  return useQuery({ queryKey: companyKeys.policies, queryFn: companyApi.policies });
}

export function useDevices(filter: DeviceFilter) {
  return useQuery({ queryKey: companyKeys.devices(filter), queryFn: () => companyApi.devices(filter) });
}

export function useConnectorRequests(enabled = true) {
  return useQuery({ queryKey: companyKeys.connectorRequests, queryFn: companyApi.connectorRequests, enabled });
}

export function useCompanyConnectors() {
  return useQuery({ queryKey: companyKeys.connectors, queryFn: companyApi.connectors });
}

export function useManagedConnectors() {
  return useQuery({ queryKey: companyKeys.managedConnectors, queryFn: companyApi.managedConnectors });
}

export function useCompanySkills() {
  return useQuery({ queryKey: companyKeys.skills, queryFn: companyApi.skills });
}
