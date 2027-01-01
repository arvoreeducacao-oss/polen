import { useMemo } from "react";
import { useSearchParams } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { dateGroupLabel, recentKinds, type RecentKind } from "../../screens/files/recent.ts";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank } from "../states.tsx";
import { feel } from "../touch.ts";
import { useDriveActions } from "./drive-actions.tsx";
import {
  ChatFilesNote,
  ClosedDrive,
  DriveFailed,
  DriveOffline,
  DriveRoom,
  DriveSection,
  DriveSkeleton,
} from "./drive-parts.tsx";
import { FileRows } from "./file-list.tsx";
import { filesByDay } from "./files.ts";
import { useDriveFiles, type DriveFiles } from "./use-drive-files.ts";

const kindParam = "type";

const kindNames: Record<RecentKind, MessageKey> = {
  all: "drive.recent.all",
  app: "files.kind.app",
  document: "files.kind.document",
  spreadsheet: "files.kind.spreadsheet",
  presentation: "files.kind.presentation",
};

function RecentFiles({ files }: { files: DriveFiles }) {
  const { t } = useI18n();
  const actions = useDriveActions();
  const [params, setParams] = useSearchParams();
  const kind = recentKinds.find((option) => option === params.get(kindParam)) ?? "all";
  const days = useMemo(
    () =>
      filesByDay(
        files.recent.filter((file) => kind === "all" || file.category === kind),
        Date.now(),
      ),
    [files.recent, kind],
  );
  const pick = (next: RecentKind) => {
    feel("pick");
    setParams(
      (current) => {
        const changed = new URLSearchParams(current);
        if (next === "all") changed.delete(kindParam);
        else changed.set(kindParam, next);
        return changed;
      },
      { replace: true },
    );
  };
  if (files.recent.length === 0)
    return <PhoneBlank title={t("drive.recent.empty")} text={t("phoneScreens.drive.recentEmpty")} />;
  return (
    <>
      <div className="ph-chips" role="radiogroup" aria-label={t("files.filter.type")}>
        {recentKinds.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === kind}
            className="ph-chip"
            onClick={() => pick(option)}
          >
            {t(kindNames[option])}
          </button>
        ))}
      </div>
      {days.length === 0 ? <PhoneBlank title={t("drive.recent.noMatch")} /> : null}
      {days.map((day) => (
        <DriveSection key={day.group} id={day.group} title={t(dateGroupLabel[day.group])}>
          <ul className="ph-chats">
            <FileRows files={day.files} about="place" actions={actions} />
          </ul>
        </DriveSection>
      ))}
      <ChatFilesNote chats={files.chats} />
      {actions.sheets}
    </>
  );
}

export function PhoneRecentScreen() {
  const { t } = useI18n();
  const offline = useOffline();
  const files = useDriveFiles();
  const { state } = files.gate;
  useKeptScroll("drive:recent", !files.loading && !files.error);
  return (
    <DriveRoom title={t("drive.recent.title")}>
      {offline ? (
        <DriveOffline />
      ) : files.loading ? (
        <DriveSkeleton />
      ) : state !== "ready" ? (
        <ClosedDrive gate={files.gate} />
      ) : files.error ? (
        <DriveFailed error={files.error} onRetry={files.retry} />
      ) : (
        <RecentFiles files={files} />
      )}
    </DriveRoom>
  );
}
