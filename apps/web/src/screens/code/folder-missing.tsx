import { CircleNotchIcon } from "@phosphor-icons/react";
import { FolderMinusIcon, FolderOpenIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { CodeSession } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { codeApi, codeKeys } from "./api.ts";
import { FolderDialog } from "./folder-dialog.tsx";

function parentOf(path: string): string {
  const cut = path.replace(/\/+$/, "").lastIndexOf("/");
  return cut > 0 ? path.slice(0, cut + 1) : "~/";
}

export function MissingFolderChip({ session, onOpen }: { session: CodeSession; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="chip code-chip-missing"
      title={session.folderPath}
      aria-label={t("code.missing.chip", { folder: session.folderName })}
      onClick={onOpen}
    >
      <FolderMinusIcon size={16} />
      <span className="code-ellipsis">{session.folderName}</span>
    </button>
  );
}

export function FolderMissingPanel({ session }: { session: CodeSession }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [dialog, setDialog] = useState(false);
  const [working, setWorking] = useState<"find" | "continue" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cloud = session.runsOn === "cloud";

  const attempt = async (kind: "find" | "continue", action: () => Promise<void>) => {
    setWorking(kind);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.code : "unknown");
    } finally {
      setWorking(null);
    }
  };

  const relocate = (folderPath: string) =>
    attempt("find", async () => {
      const result = await codeApi.relocateFolder(session.id, { folderPath });
      client.setQueryData(codeKeys.session(session.id), result.session);
      void client.invalidateQueries({ queryKey: codeKeys.sessions });
    });

  const continueWithout = () =>
    attempt("continue", async () => {
      await codeApi.detachFolder(session.id);
      await client.invalidateQueries({ queryKey: keys.conversation(session.id) });
      client.removeQueries({ queryKey: codeKeys.session(session.id) });
      void client.invalidateQueries({ queryKey: codeKeys.sessions });
      void client.invalidateQueries({ queryKey: ["conversations"] });
    });

  return (
    <div className="center-state" data-el="folder-missing">
      <div className="box empty-box code-missing">
        <span className="empty-icon code-missing-icon" aria-hidden="true">
          <FolderMinusIcon />
        </span>
        <div className="empty-title">{t("code.missing.title", { folder: session.folderName })}</div>
        <p className="sub2 code-missing-help">
          {t(cloud ? "code.missing.helpCloud" : "code.missing.help", { path: session.folderPath })}
        </p>
        {error ? (
          <p className="help err" role="alert">
            {t(`code.error.${error}` as MessageKey)}
          </p>
        ) : null}
        <div className="row code-missing-actions">
          <button
            type="button"
            className="btn p"
            data-el="pick-again"
            disabled={working !== null}
            onClick={() => setDialog(true)}
          >
            {working === "find" ? <CircleNotchIcon size={16} className="spin" /> : <FolderOpenIcon size={16} />}
            {t("code.missing.find")}
          </button>
          <button type="button" className="btn" disabled={working !== null} onClick={() => void continueWithout()}>
            {working === "continue" ? <CircleNotchIcon size={16} className="spin" /> : null}
            {t("code.missing.continue")}
          </button>
        </div>
        {session.branch && session.pullRequest ? (
          <div className="faint code-missing-note">{t("code.missing.branchOnGitHub", { branch: session.branch })}</div>
        ) : null}
      </div>
      {dialog ? (
        <FolderDialog
          cloud={cloud}
          initialPath={parentOf(session.folderPath)}
          onClose={() => setDialog(false)}
          onAdded={(folder) => {
            setDialog(false);
            void relocate(folder.path);
          }}
        />
      ) : null}
    </div>
  );
}
