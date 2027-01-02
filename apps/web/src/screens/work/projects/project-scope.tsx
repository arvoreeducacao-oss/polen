import { CheckIcon, CircleNotchIcon } from "@phosphor-icons/react";
import { PlugsIcon } from "../../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import type { Connector, ProjectMemoryMode } from "@polen/shared";
import { request } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { useConnectors } from "../../personalize/api.ts";
import { ConnectorLogo } from "../../personalize/connectors/connector-logo.tsx";
import { usePopover } from "../shared/hooks.ts";
import { Floating } from "../../../components/floating.tsx";

const json = (body: unknown) => JSON.stringify(body);

export const scopeKeys = {
  connectors: (projectId: string) => ["project-scope", "connectors", projectId] as const,
  memory: (projectId: string) => ["project-scope", "memory", projectId] as const,
};

const scopeApi = {
  connectors: (projectId: string) =>
    request<{ connectorIds: string[] | null }>(`/api/connectors/projects/${projectId}`),
  setConnectors: (projectId: string, connectorIds: string[] | null) =>
    request<{ connectorIds: string[] | null }>(`/api/connectors/projects/${projectId}`, {
      method: "PUT",
      body: json({ connectorIds }),
    }),
  memory: (projectId: string) => request<{ scope: ProjectMemoryMode }>(`/api/memory/projects/${projectId}`),
  setMemory: (projectId: string, scope: ProjectMemoryMode) =>
    request<{ scope: ProjectMemoryMode }>(`/api/memory/projects/${projectId}`, {
      method: "PUT",
      body: json({ scope }),
    }),
};

export function chosenConnectors(chosen: string[] | null, available: Pick<Connector, "id">[]): Set<string> {
  return new Set(chosen ?? available.map((connector) => connector.id));
}

export function toggleConnector(
  chosen: string[] | null,
  available: Pick<Connector, "id">[],
  connectorId: string,
): string[] {
  const next = chosenConnectors(chosen, available);
  if (next.has(connectorId)) next.delete(connectorId);
  else next.add(connectorId);
  return available.map((connector) => connector.id).filter((id) => next.has(id));
}

export function useProjectConnectors(projectId: string) {
  const client = useQueryClient();
  const connectors = useConnectors();
  const chosen = useQuery({ queryKey: scopeKeys.connectors(projectId), queryFn: () => scopeApi.connectors(projectId) });
  const save = useMutation({
    mutationFn: (connectorIds: string[] | null) => scopeApi.setConnectors(projectId, connectorIds),
    onSuccess: (data) => client.setQueryData(scopeKeys.connectors(projectId), data),
  });
  return { connectors, chosen, save };
}

export function useProjectMemory(projectId: string) {
  const client = useQueryClient();
  const memory = useQuery({ queryKey: scopeKeys.memory(projectId), queryFn: () => scopeApi.memory(projectId) });
  const save = useMutation({
    mutationFn: (scope: ProjectMemoryMode) => scopeApi.setMemory(projectId, scope),
    onSuccess: (data) => client.setQueryData(scopeKeys.memory(projectId), data),
  });
  return { memory, save };
}

export function ProjectConnectors({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const { connectors, chosen, save } = useProjectConnectors(projectId);

  if (connectors.isLoading || chosen.isLoading) {
    return <CircleNotchIcon size={14} className="spin muted" aria-label={t("common.loading")} />;
  }
  if (connectors.error || chosen.error || !connectors.data || !chosen.data) {
    return <span className="muted">{t("work.project.scopeLoadFailed")}</span>;
  }

  const available = connectors.data.connectors.filter((connector) => connector.enabled);
  if (available.length === 0) {
    return (
      <Link to="/settings/connectors" className="accent">
        {t("work.project.connectorsAdd")}
      </Link>
    );
  }

  const ids = chosen.data.connectorIds;
  const selected = chosenConnectors(ids, available);
  const shown = available.filter((connector) => selected.has(connector.id));

  return (
    <div className="pop-anchor project-connectors" ref={ref}>
      <button
        className="project-connectors-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("work.project.connectorsChoose")}
        title={shown.map((connector) => connector.name).join(", ")}
        onClick={() => setOpen((value) => !value)}
      >
        {ids === null ? (
          <span>{t("work.project.connectorsShared")}</span>
        ) : shown.length === 0 ? (
          <span>{t("work.project.connectorsNone")}</span>
        ) : (
          shown
            .slice(0, 6)
            .map((connector) => (
              <ConnectorLogo
                key={connector.id}
                name={connector.name}
                catalogId={connector.catalogId}
                url={connector.url}
                local={connector.transport === "stdio"}
              />
            ))
        )}
        {save.isPending ? <CircleNotchIcon size={13} className="spin muted" /> : null}
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="end"
          className="pop artifact-menu project-connectors-menu"
          role="menu"
          aria-label={t("work.project.connectors")}
        >
          <button
            className={`menu-row${ids === null ? " on" : ""}`}
            role="menuitemradio"
            aria-checked={ids === null}
            onClick={() => save.mutate(null)}
          >
            {ids === null ? <CheckIcon size={14} className="menu-check" /> : <PlugsIcon size={14} />}
            {t("work.project.connectorsShared")}
          </button>
          <div className="divider" />
          {available.map((connector) => (
            <button
              key={connector.id}
              className="menu-row"
              role="menuitemcheckbox"
              aria-checked={selected.has(connector.id)}
              onClick={() => save.mutate(toggleConnector(ids, available, connector.id))}
            >
              <ConnectorLogo
                name={connector.name}
                catalogId={connector.catalogId}
                url={connector.url}
                local={connector.transport === "stdio"}
              />
              <span className="project-connector-name">{connector.name}</span>
              <span className="sp" />
              <span className="tog" aria-checked={selected.has(connector.id)} role="presentation" />
            </button>
          ))}
        </Floating>
      ) : null}
      {save.isError ? <p className="help project-scope-error">{t("work.project.scopeSaveFailed")}</p> : null}
    </div>
  );
}

export function ProjectMemory({ projectId, labelledBy }: { projectId: string; labelledBy: string }) {
  const { t } = useI18n();
  const { memory, save } = useProjectMemory(projectId);

  if (memory.isLoading) return <CircleNotchIcon size={14} className="spin muted" aria-label={t("common.loading")} />;
  if (memory.error || !memory.data) return <span className="muted">{t("work.project.scopeLoadFailed")}</span>;

  const onlyProject = memory.data.scope === "project";
  return (
    <div>
      <button
        className="project-toggle"
        role="switch"
        aria-checked={onlyProject}
        aria-labelledby={labelledBy}
        disabled={save.isPending}
        onClick={() => save.mutate(onlyProject ? "shared" : "project")}
      >
        <span className="tog" aria-checked={onlyProject} role="presentation" />
        {onlyProject ? t("work.project.memoryProject") : t("work.project.memoryShared")}
      </button>
      {save.isError ? <p className="help project-scope-error">{t("work.project.scopeSaveFailed")}</p> : null}
    </div>
  );
}
