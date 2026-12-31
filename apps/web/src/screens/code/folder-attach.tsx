import {
  CaretRightIcon,
  CheckIcon,
  CloudIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  FolderSimpleIcon,
  GitBranchIcon,
  LaptopIcon,
  ListChecksIcon,
  LockSimpleIcon,
  PaperclipIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { CodeEngine, CodeFolder, ModelSelection, PermissionMode } from "@polen/shared";
import type { ComposerPlusControls } from "../../components/composer.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { codeApi, codeKeys } from "./api.ts";
import { useCapabilities, useSessionPlace } from "./capabilities.ts";
import "./code.css";
import { useCompanyCode } from "./company-code.ts";
import { CodeModelPicker, engineOrder, preferredOption, useEngineGroups } from "./engines.tsx";
import { ChipMenu } from "./menu.tsx";
import { PermissionModeMenu } from "./permission-mode.tsx";
import { useRunsOnLabel } from "./session-status.tsx";
import { Floating } from "../../components/floating.tsx";
import { useMacs } from "../this-mac/api.ts";
import type { RefObject } from "react";

type Place = "this_computer" | "cloud";

export type FolderChoice = CodeFolder & { device?: { id: string; name: string } };

export function placeOfFolder(folder: FolderChoice): { runsOn?: "desktop"; deviceId?: string } {
  return folder.device ? { runsOn: "desktop", deviceId: folder.device.id } : {};
}

export function useMacFolders(enabled: boolean): { id: string; name: string; folders: FolderChoice[] }[] {
  const macs = useMacs();
  if (!enabled) return [];
  return (macs.data ?? [])
    .filter((mac) => mac.folders.length > 0)
    .map((mac) => ({
      id: mac.id,
      name: mac.name,
      folders: mac.folders.map((folder) => ({
        path: folder.path,
        name: folder.name,
        isGit: false,
        branch: null,
        lastUsedAt: mac.connectedAt,
        device: { id: mac.id, name: mac.name },
      })),
    }));
}

function FolderRow({ folder, onPick }: { folder: FolderChoice; onPick: () => void }) {
  return (
    <button type="button" className="menu-row code-folder-row" title={folder.path} onClick={onPick}>
      {folder.device ? (
        <LaptopIcon size={16} className="muted" />
      ) : folder.isGit ? (
        <GitBranchIcon size={16} className="muted" />
      ) : (
        <FolderSimpleIcon size={16} className="muted" />
      )}
      <span className="code-folder-row-text">
        <span className="code-ellipsis">{folder.name}</span>
        <span className="mono faint code-ellipsis code-folder-row-path">
          {folder.branch ? `${folder.path} · ${folder.branch}` : folder.path}
        </span>
      </span>
    </button>
  );
}

export function FolderPanel({
  place,
  side,
  onPick,
  onAddFolder,
  className,
  title,
  anchor,
  macs = false,
}: {
  place: Place;
  side: "top" | "bottom";
  anchor?: RefObject<HTMLElement | null>;
  onPick: (folder: FolderChoice) => void;
  onAddFolder: () => void;
  className?: string;
  title?: string;
  macs?: boolean;
}) {
  const { t } = useI18n();
  const runsOnLabel = useRunsOnLabel();
  const folders = useQuery({
    queryKey: codeKeys.folders,
    queryFn: async () => (await codeApi.folders()).folders,
  });
  const list = folders.data ?? [];
  const macFolders = useMacFolders(macs && place === "cloud");
  const cloudEmpty = place === "cloud" && folders.isSuccess && list.length === 0 && macFolders.length === 0;

  const panelClass = `pop code-folder-panel${className ? ` ${className}` : ""}`;
  const panelLabel = title ?? t("code.attach.workInFolder");
  const content = (
    <>
      <div className="row code-folder-panel-head">
        <span className="code-folder-panel-title">{title ?? t("code.attach.workInFolder")}</span>
        <span className="sp" />
        <span className="faint row code-folder-panel-place">
          {place === "cloud" ? <CloudIcon size={14} /> : <LaptopIcon size={14} />}
          {runsOnLabel(place)}
        </span>
      </div>
      {folders.isLoading ? (
        <div className="menu-row faint code-folder-row" role="status">
          {t("common.loading")}
        </div>
      ) : folders.error ? (
        <div className="code-folder-panel-state" role="alert">
          <div className="faint">{t("code.attach.foldersFailed")}</div>
          <button type="button" className="btn sm" onClick={() => void folders.refetch()}>
            {t("common.retry")}
          </button>
        </div>
      ) : cloudEmpty ? (
        <div className="code-folder-panel-empty">
          <span className="code-folder-panel-icon">
            <FolderSimpleIcon size={20} />
          </span>
          <div className="code-folder-panel-empty-title">{t("code.attach.emptyCloud")}</div>
          <div className="sub2 code-folder-panel-empty-help">{t("code.attach.emptyCloudHelp")}</div>
          <button type="button" className="btn p sm" onClick={onAddFolder}>
            <FolderPlusIcon size={16} />
            {t("code.home.addFolder")}
          </button>
          <div className="faint code-folder-panel-note">{t("code.attach.desktopNote")}</div>
        </div>
      ) : (
        <>
          {list.length > 0 ? <div className="sh code-folder-panel-section">{t("code.attach.recent")}</div> : null}
          <div className="code-menu-scroll">
            {list.map((folder) => (
              <FolderRow key={folder.path} folder={folder} onPick={() => onPick(folder)} />
            ))}
            {macFolders.map((mac) => (
              <div key={mac.id} data-el="mac-folders">
                <div className="sh code-folder-panel-section">{t("code.attach.onMac", { name: mac.name })}</div>
                {mac.folders.map((folder) => (
                  <FolderRow key={folder.path} folder={folder} onPick={() => onPick(folder)} />
                ))}
              </div>
            ))}
          </div>
          <button type="button" className="menu-row code-folder-row" onClick={onAddFolder}>
            {place === "cloud" ? (
              <FolderPlusIcon size={16} className="muted" />
            ) : (
              <FolderOpenIcon size={16} className="muted" />
            )}
            {t(place === "cloud" ? "code.attach.addCloudFolder" : "code.attach.chooseFolder")}
          </button>
        </>
      )}
      {cloudEmpty ? null : <div className="faint code-folder-panel-foot">{t("code.attach.branchNote")}</div>}
    </>
  );
  if (anchor) {
    return (
      <Floating
        anchor={anchor}
        side={side}
        align="end"
        offset={6}
        className={panelClass}
        role="dialog"
        label={panelLabel}
      >
        {content}
      </Floating>
    );
  }
  return (
    <div className={panelClass} data-side={side} role="dialog" aria-label={panelLabel}>
      {content}
    </div>
  );
}

export function useFolderAvailability(disabled = false) {
  const { t } = useI18n();
  const place = useSessionPlace();
  const capabilities = useCapabilities();
  const company = useCompanyCode();
  const companyBlock = place ? company.folderBlock(place) : null;
  const blockedBecause = () => {
    if (companyBlock === "place") {
      return t(place === "cloud" ? "code.company.placeCloud" : "code.company.placeComputer", {
        company: company.company,
      });
    }
    return t("code.company.noAgents", { company: company.company });
  };
  const why = companyBlock
    ? `${t("code.company.blocked")}. ${blockedBecause()}`
    : !capabilities.isLoading && !place
      ? t("code.home.serverOnly")
      : disabled
        ? t("code.error.busy")
        : null;
  return { place, companyBlock, available: Boolean(place) && !disabled && !companyBlock, why };
}

export function FolderPlusMenu({
  controls,
  onPick,
  onAddFolder,
  disabled = false,
}: {
  controls: ComposerPlusControls;
  onPick: (folder: FolderChoice) => void;
  onAddFolder: () => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const { place, companyBlock, available, why } = useFolderAvailability(disabled);
  const [panel, setPanel] = useState(false);

  return (
    <>
      <button type="button" className="menu-row" style={{ paddingLeft: 8 }} onClick={controls.addFiles}>
        <PaperclipIcon size={16} />
        {t("code.attach.addFiles")}
      </button>
      <div className="code-plus-divider" role="separator" />
      <button
        type="button"
        className={`menu-row${panel ? " on" : ""}`}
        style={{ paddingLeft: 8 }}
        aria-expanded={panel}
        disabled={!available}
        onClick={() => setPanel((open) => !open)}
      >
        <FolderSimpleIcon size={16} className={companyBlock ? undefined : "accent"} />
        {t("code.attach.workInFolder")}
        <span className="sp" />
        {companyBlock ? <LockSimpleIcon size={13} className="faint" /> : <CaretRightIcon size={12} className="faint" />}
      </button>
      {why ? <div className="faint code-menu-help code-plus-help">{why}</div> : null}
      {panel && place && available ? (
        <FolderPanel
          place={place}
          side={controls.side}
          macs
          onPick={(folder) => {
            controls.close();
            onPick(folder);
          }}
          onAddFolder={() => {
            controls.close();
            onAddFolder();
          }}
        />
      ) : null}
    </>
  );
}

export function FolderPill({
  folder,
  baseBranch,
  onBranch,
  onRemove,
  side = "top",
}: {
  folder: FolderChoice;
  baseBranch: string | null;
  onBranch: (branch: string) => void;
  onRemove: () => void;
  side?: "top" | "bottom";
}) {
  const { t } = useI18n();
  const branches = useQuery({
    queryKey: codeKeys.branches(folder.path),
    queryFn: () => codeApi.branches(folder.path),
    enabled: folder.isGit,
  });
  const branch = baseBranch ?? branches.data?.current ?? folder.branch;

  return (
    <span
      className="code-folder-pill"
      title={folder.device ? `${folder.device.name} · ${folder.path}` : folder.path}
      data-el="folder-pill"
    >
      {folder.device ? (
        <LaptopIcon size={15} />
      ) : folder.isGit ? (
        <GitBranchIcon size={15} />
      ) : (
        <FolderSimpleIcon size={15} />
      )}
      <span className="code-ellipsis code-folder-pill-name">{folder.name}</span>
      {folder.isGit ? (
        <ChipMenu
          icon={null}
          label={<span className="mono">{branch ?? t("code.home.noBranch")}</span>}
          className="code-folder-pill-branch"
          side={side}
          width={260}
        >
          {(close) => (
            <div className="code-menu-scroll">
              {(branches.data?.branches ?? []).map((name) => (
                <button
                  key={name}
                  type="button"
                  role="menuitemradio"
                  aria-checked={name === branch}
                  className="menu-row mono"
                  onClick={() => {
                    onBranch(name);
                    close();
                  }}
                >
                  <span className="code-ellipsis">{name}</span>
                  <span className="sp" />
                  {name === branch ? <CheckIcon size={14} className="accent" /> : null}
                </button>
              ))}
              {branches.isLoading ? <div className="menu-row faint">{t("common.loading")}</div> : null}
              {branches.error ? <div className="menu-row faint">{t("code.attach.branchesFailed")}</div> : null}
            </div>
          )}
        </ChipMenu>
      ) : null}
      <button
        type="button"
        className="code-folder-pill-remove"
        aria-label={t("code.attach.removeFolder")}
        title={t("code.attach.removeFolder")}
        onClick={onRemove}
      >
        <XIcon size={12} />
      </button>
    </span>
  );
}

export function useFolderWork() {
  const capabilities = useCapabilities();
  const { groups } = useEngineGroups();
  const company = useCompanyCode();
  const [folder, setFolder] = useState<FolderChoice | null>(null);
  const [baseBranch, setBaseBranch] = useState<string | null>(null);
  const [model, setModel] = useState<ModelSelection | null>(null);
  const [engine, setEngine] = useState<CodeEngine | null>(null);
  const [mode, setMode] = useState<PermissionMode>("ask");
  const [planFirst, setPlanFirst] = useState(false);

  const supported = (engine: CodeEngine) => Boolean(capabilities.data?.engines[engine].supported);

  useEffect(() => {
    if (!folder || !capabilities.data) return;
    if (model && !(engine && company.engineBlocked(engine))) return;
    for (const candidate of engineOrder) {
      if (!capabilities.data.engines[candidate].supported || company.engineBlocked(candidate)) continue;
      const preferred = preferredOption(groups.find((group) => group.engine === candidate));
      if (preferred) {
        setModel(preferred);
        setEngine(candidate);
        return;
      }
    }
  }, [folder, groups, model, engine, company, capabilities.data]);

  return {
    folder,
    baseBranch,
    model,
    engine,
    mode,
    planFirst,
    supported,
    choose: (selection: ModelSelection, chosen: CodeEngine) => {
      setModel(selection);
      setEngine(chosen);
    },
    setMode,
    setPlanFirst,
    setBaseBranch,
    pick: (next: FolderChoice) => {
      setFolder(next);
      setBaseBranch(null);
    },
    clear: () => {
      setFolder(null);
      setBaseBranch(null);
    },
  };
}

export type FolderWork = ReturnType<typeof useFolderWork>;

export function WhoWorksPicker({ work, placement = "up" }: { work: FolderWork; placement?: "up" | "down" }) {
  const { t } = useI18n();
  if (!work.folder) return null;
  const side = placement === "up" ? "top" : "bottom";
  return (
    <CodeModelPicker
      value={work.model}
      engine={work.engine}
      onChange={work.choose}
      supported={work.supported}
      variant="who"
      placement={placement}
      title={t("code.attach.whoWorks", { folder: work.folder.name })}
      footer={
        <>
          <div className="row code-who-footer">
            <span className="code-who-footer-label">{t("code.attach.beforeCommands")}</span>
            <span className="sp" />
            <PermissionModeMenu value={work.mode} onChange={work.setMode} side={side} align="right" />
          </div>
          <button
            type="button"
            className="menu-row"
            style={{ paddingLeft: 8 }}
            role="menuitemcheckbox"
            aria-checked={work.planFirst}
            onClick={() => work.setPlanFirst(!work.planFirst)}
          >
            <ListChecksIcon size={16} />
            {t("code.home.planFirst")}
            <span className="sp" />
            <span className="tog" aria-checked={work.planFirst} role="presentation" />
          </button>
        </>
      }
    />
  );
}

export function useAttachFolder(conversationId: string | undefined) {
  const client = useQueryClient();
  const place = useSessionPlace();
  const [attaching, setAttaching] = useState<FolderChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);

  const attach = async (folder: FolderChoice) => {
    if (!conversationId) return;
    setAttaching(folder);
    setError(null);
    try {
      await codeApi.attachFolder(conversationId, {
        folderPath: folder.path,
        permissionMode: "ask",
        planFirst: false,
        ...placeOfFolder(folder),
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: codeKeys.sessions }),
        client.invalidateQueries({ queryKey: keys.conversation(conversationId) }),
        client.invalidateQueries({ queryKey: ["conversations"] }),
      ]);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.code : "unknown");
    } finally {
      setAttaching(null);
    }
  };

  return { place, attaching, error, dialog, setDialog, attach };
}
