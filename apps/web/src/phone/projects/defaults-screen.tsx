import { useCallback, useState } from "react";
import type { Project, UpdateProjectBody } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { ConnectorLogo } from "../../screens/personalize/connectors/connector-logo.tsx";
import { useSaveProject } from "../../screens/work/projects/project-changes.ts";
import {
  chosenConnectors,
  toggleConnector,
  useProjectConnectors,
  useProjectMemory,
} from "../../screens/work/projects/project-scope.tsx";
import { ModelSheet } from "../model-sheet.tsx";
import { PageFailure } from "../page-parts.tsx";
import { PhoneRoom } from "../room.tsx";
import { GoRow, OpenRow, SwitchRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { projectPath } from "./paths.ts";
import { ProjectNotReady, useProjectHere } from "./project-here.tsx";
import { useModelName } from "./project-words.ts";
import "./projects.css";

function ConnectorsSheet({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useI18n();
  const { connectors, chosen, save } = useProjectConnectors(projectId);
  const available = (connectors.data?.connectors ?? []).filter(({ enabled }) => enabled);
  const ids = save.isPending ? save.variables : (chosen.data?.connectorIds ?? null);
  const selected = chosenConnectors(ids, available);
  const change = (next: string[] | null) => save.mutate(next, { onError: () => feel("wrong") });
  return (
    <Sheet title={t("work.project.connectors")} onClose={onClose}>
      {connectors.isLoading || chosen.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} count={4} />
      ) : !connectors.data || !chosen.data ? (
        <PageFailure
          text={t("common.somethingWrong")}
          onRetry={() => {
            void connectors.refetch();
            void chosen.refetch();
          }}
        />
      ) : available.length === 0 ? (
        <div className="ph-sheet-rows">
          <GoRow label={t("work.project.connectorsAdd")} to="/settings/connectors" />
        </div>
      ) : (
        <div className="ph-sheet-rows">
          <SwitchRow
            label={t("work.project.connectorsShared")}
            on={ids === null}
            onChange={() => change(ids === null ? available.map(({ id }) => id) : null)}
          />
          {available.map((connector) => (
            <SwitchRow
              key={connector.id}
              lead={
                <span className="ph-project-logo" aria-hidden="true">
                  <ConnectorLogo
                    name={connector.name}
                    catalogId={connector.catalogId}
                    url={connector.url}
                    local={connector.transport === "stdio"}
                    size={20}
                  />
                </span>
              }
              label={connector.name}
              on={selected.has(connector.id)}
              onChange={() => change(toggleConnector(ids, available, connector.id))}
            />
          ))}
        </div>
      )}
      {save.isError ? (
        <p className="ph-error" role="alert">
          {t("work.project.scopeSaveFailed")}
        </p>
      ) : null}
    </Sheet>
  );
}

function useConnectorsLine(projectId: string): string | null {
  const { t, locale } = useI18n();
  const { connectors, chosen } = useProjectConnectors(projectId);
  if (connectors.isLoading || chosen.isLoading) return null;
  if (!connectors.data || !chosen.data) return t("common.somethingWrong");
  const ids = chosen.data.connectorIds;
  if (ids === null) return t("work.project.connectorsShared");
  const names = connectors.data.connectors
    .filter(({ id, enabled }) => enabled && ids.includes(id))
    .map(({ name }) => name);
  if (names.length === 0) return t("work.project.connectorsNone");
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
}

function MemoryRow({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { memory, save } = useProjectMemory(projectId);
  if (memory.isError && !memory.data)
    return (
      <OpenRow
        label={t("work.project.memory")}
        line={t("phoneScreens.projects.tapToRetry")}
        acts
        onOpen={() => void memory.refetch()}
      />
    );
  const scope = save.isPending ? save.variables : memory.data?.scope;
  const only = scope === "project";
  return (
    <>
      <SwitchRow
        label={t("phoneScreens.projects.ownMemory")}
        line={only ? null : t("work.project.memoryShared")}
        on={only}
        disabled={memory.isLoading || save.isPending}
        onChange={() => save.mutate(only ? "shared" : "project", { onError: () => feel("wrong") })}
      />
      {save.isError ? (
        <p className="ph-error ph-project-row-error" role="alert">
          {t("work.project.scopeSaveFailed")}
        </p>
      ) : null}
    </>
  );
}

type Choosing = "model" | "fallback" | "connectors";

function DefaultsRoom({ project }: { project: Project }) {
  const { t } = useI18n();
  const save = useSaveProject(project.id);
  const [failed, setFailed] = useState(false);
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const stop = useCallback(() => setChoosing(null), []);
  const models = useModels().data?.models ?? [];
  const model = useModelName(project.model);
  const fallback = useModelName(project.fallback);
  const connectors = useConnectorsLine(project.id);
  const main = project.model?.connectionId ?? null;
  const noOther = models.length > 0 && models.every(({ connectionId }) => connectionId === main);
  const change = async (patch: UpdateProjectBody) => {
    setFailed(false);
    try {
      await save(patch);
    } catch {
      feel("wrong");
      setFailed(true);
    }
  };
  return (
    <PhoneRoom parent={projectPath(project.id)}>
      <h1 className="ph-room-name">{t("work.project.defaults")}</h1>
      <p className="ph-room-line">{t("phoneScreens.projects.defaultsHelp", { name: project.name })}</p>
      {failed ? (
        <p className="ph-error" role="alert">
          {t("work.project.scopeSaveFailed")}
        </p>
      ) : null}
      <div className="ph-group">
        <OpenRow
          label={t("phoneScreens.add.model")}
          line={model ?? t("work.project.useDefault")}
          onOpen={() => setChoosing("model")}
        />
        <OpenRow
          label={t("work.project.fallback")}
          line={noOther ? t("work.project.fallbackNeedsAnother") : (fallback ?? t("work.project.noFallback"))}
          disabled={noOther}
          onOpen={() => setChoosing("fallback")}
        />
        <OpenRow label={t("work.project.connectors")} line={connectors} onOpen={() => setChoosing("connectors")} />
        <MemoryRow projectId={project.id} />
      </div>
      <p className="ph-help">{t("phoneScreens.projects.fallbackHelp")}</p>
      {choosing === "model" ? (
        <ModelSheet
          title={t("phoneScreens.add.model")}
          none={t("work.project.useDefault")}
          value={project.model}
          onPick={(next) => void change({ model: next })}
          onClose={stop}
        />
      ) : null}
      {choosing === "fallback" ? (
        <ModelSheet
          title={t("work.project.fallback")}
          none={t("work.project.noFallback")}
          value={project.fallback}
          otherThan={main}
          onPick={(next) => void change({ fallback: next })}
          onClose={stop}
        />
      ) : null}
      {choosing === "connectors" ? <ConnectorsSheet projectId={project.id} onClose={stop} /> : null}
    </PhoneRoom>
  );
}

export function PhoneProjectDefaultsScreen() {
  const query = useProjectHere();
  return query.data ? <DefaultsRoom project={query.data.project} /> : <ProjectNotReady query={query} />;
}
