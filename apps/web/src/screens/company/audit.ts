import {
  TaskKind,
  autoKindKey,
  type CompanyAuditAction,
  type CompanyAuditEvent,
  type CompanyChatEntry,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

export const auditActionText: Record<CompanyAuditAction, MessageKey> = {
  connection_added: "company.audit.action.connection_added",
  connection_changed: "company.audit.action.connection_changed",
  connection_key_replaced: "company.audit.action.connection_key_replaced",
  connection_removed: "company.audit.action.connection_removed",
  models_changed: "company.audit.action.models_changed",
  limits_changed: "company.audit.action.limits_changed",
  policies_changed: "company.audit.action.policies_changed",
  connectors_changed: "company.audit.action.connectors_changed",
  connector_added: "company.audit.action.connector_added",
  skill_published: "company.audit.action.skill_published",
  skill_changed: "company.audit.action.skill_changed",
  skill_removed: "company.audit.action.skill_removed",
  skill_key_created: "company.audit.action.skill_key_created",
  skill_key_revoked: "company.audit.action.skill_key_revoked",
  group_created: "company.audit.action.group_created",
  group_renamed: "company.audit.action.group_renamed",
  group_removed: "company.audit.action.group_removed",
  group_members_changed: "company.audit.action.group_members_changed",
  role_changed: "company.audit.action.role_changed",
  access_removed: "company.audit.action.access_removed",
  access_restored: "company.audit.action.access_restored",
  manager_changed: "company.audit.action.manager_changed",
  device_removed: "company.audit.action.device_removed",
  chat_viewed: "company.audit.action.chat_viewed",
  audit_exported: "company.audit.action.audit_exported",
  usage_exported: "company.audit.action.usage_exported",
  limit_warning: "company.audit.action.limit_warning",
  limit_reached: "company.audit.action.limit_reached",
  retention_purged: "company.audit.action.retention_purged",
  connector_tool_called: "company.audit.action.connector_tool_called",
  connector_resource_read: "company.audit.action.connector_resource_read",
  ai_tasks_changed: "company.audit.action.ai_tasks_changed",
  connector_tool_reviewed: "company.audit.action.connector_tool_reviewed",
  slack_app_configured: "company.audit.action.slack_app_configured",
  slack_app_removed: "company.audit.action.slack_app_removed",
  agent_created: "company.audit.action.agent_created",
  agent_changed: "company.audit.action.agent_changed",
  agent_paused: "company.audit.action.agent_paused",
  agent_resumed: "company.audit.action.agent_resumed",
  agent_members_changed: "company.audit.action.agent_members_changed",
  agent_skills_changed: "company.audit.action.agent_skills_changed",
  request_queue_changed: "company.audit.action.request_queue_changed",
  request_queue_imported: "company.audit.action.request_queue_imported",
  agent_channel_changed: "company.audit.action.agent_channel_changed",
  agent_api_key_created: "company.audit.action.agent_api_key_created",
  agent_api_key_revoked: "company.audit.action.agent_api_key_revoked",
  agent_webhook_changed: "company.audit.action.agent_webhook_changed",
  agent_whatsapp_changed: "company.audit.action.agent_whatsapp_changed",
  agent_computer_changed: "company.audit.action.agent_computer_changed",
  agent_drive_folder_changed: "company.audit.action.agent_drive_folder_changed",
  phone_widget_kept: "company.audit.action.phone_widget_kept",
  phone_widget_removed: "company.audit.action.phone_widget_removed",
};

export function eventTarget(event: CompanyAuditEvent, t: (key: MessageKey) => string): string {
  if (event.object.kind !== "ai_task") return event.object.label;
  const kind = TaskKind.safeParse(event.object.label);
  return kind.success ? t(autoKindKey(kind.data)) : event.object.label;
}

const keyActions = new Set<CompanyAuditAction>(["connection_added", "connection_key_replaced", "slack_app_configured"]);

export function touchesKey(event: CompanyAuditEvent): boolean {
  return keyActions.has(event.action);
}

export function eventOwner(event: CompanyAuditEvent): string | null {
  const owner = event.detail.owner;
  return typeof owner === "string" && owner.trim() ? owner : null;
}

export function canOpenChat(entry: CompanyChatEntry): boolean {
  return !entry.incognito && entry.content === "kept";
}
