import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { maxDriveTitleLength, type DriveItem, type DrivePrincipalSummary } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys, useDriveDirectory } from "../../screens/drive/api.ts";
import { useDebounced } from "../../screens/drive/sharing.ts";
import { teamFolderFailure } from "../../screens/drive/team-folders.tsx";
import { NameForm } from "../name-form.tsx";
import { PageFailure, PageSearch } from "../page-parts.tsx";
import { ChoiceRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { folderPath } from "./paths.ts";

function useFolderMade() {
  const { t } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  return ({ id, title }: DriveItem) => {
    void client.invalidateQueries({ queryKey: driveKeys.all });
    showToast({
      text: t("phoneScreens.drive.folderMade", { title }),
      action: { label: t("files.open"), run: () => void navigate(folderPath(id)) },
    });
  };
}

export function NewFolderSheet({ parentId, onClose }: { parentId: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const made = useFolderMade();
  return (
    <Sheet title={t("drive.newFolder")} onClose={onClose}>
      {(done) => (
        <NameForm
          label={t("drive.name")}
          placeholder={t("drive.name")}
          maxLength={maxDriveTitleLength}
          submit={t("drive.create")}
          failed={t("drive.nameFailed")}
          onDone={done}
          onSave={async (title) => made(await driveApi.createFolder(title, parentId))}
        />
      )}
    </Sheet>
  );
}

function Groups({
  query,
  group,
  onPick,
}: {
  query: string;
  group: DrivePrincipalSummary | null;
  onPick: (group: DrivePrincipalSummary) => void;
}) {
  const { t, plural } = useI18n();
  const search = useDebounced(query.trim(), 200);
  const results = useDriveDirectory(search, search.length > 0);
  if (query.trim() === "") return null;
  if (results.isError)
    return <PageFailure text={t("phoneScreens.drive.groupsFailed")} onRetry={() => void results.refetch()} />;
  if (results.isLoading || search !== query.trim()) return <p className="ph-page-note">{t("drive.share.searching")}</p>;
  const groups = (results.data ?? []).filter(({ principal }) => principal.kind === "group");
  if (groups.length === 0) return <p className="ph-page-note">{t("drive.team.noGroup", { query: search })}</p>;
  return (
    <div role="radiogroup" aria-label={t("drive.team.group")}>
      {groups.map((option) => (
        <ChoiceRow
          key={option.principal.id}
          label={option.name}
          line={plural("drive.share.groupOf", option.members ?? 0)}
          chosen={option.principal.id === group?.principal.id}
          onPick={() => onPick(option)}
        />
      ))}
    </div>
  );
}

function TeamFolderForm({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const made = useFolderMade();
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<DrivePrincipalSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const title = name.trim();
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!title || !group || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      made(await driveApi.createTeamFolder(title, group.principal.id));
      feel("done");
      onDone();
    } catch (error) {
      feel("wrong");
      setFailure(teamFolderFailure(error));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(event) => void create(event)}>
      <input
        className="ph-field"
        data-first-focus
        aria-label={t("drive.name")}
        placeholder={t("drive.team.namePlaceholder")}
        maxLength={maxDriveTitleLength}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <p className="ph-page-group">{t("drive.team.group")}</p>
      <PageSearch
        label={t("drive.team.groupPlaceholder")}
        value={query}
        onChange={(text) => {
          setQuery(text);
          setGroup(null);
        }}
      />
      <Groups query={query} group={group} onPick={setGroup} />
      <p className="ph-page-foot">{t("drive.team.groupHelp")}</p>
      {failure ? (
        <p className="ph-error" role="alert">
          {t(failure)}
        </p>
      ) : null}
      <button className="ph-bt go full" disabled={!title || !group || busy}>
        {t("drive.create")}
      </button>
    </form>
  );
}

export function NewTeamFolderSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet title={t("drive.team.new")} onClose={onClose}>
      {(done) => <TeamFolderForm onDone={done} />}
    </Sheet>
  );
}
