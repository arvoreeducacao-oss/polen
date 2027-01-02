import { CloudSlashIcon, CloudWarningIcon, LinkBreakIcon } from "../../components/icons.tsx";
import { useCallback, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import type { DriveGateState } from "../../screens/drive/drive-gate.tsx";
import { folderLine } from "../../screens/files/folder-line.ts";
import type { ChatFilesState } from "../../screens/files/library-data.tsx";
import { ItemMenu, type HeldRow } from "../item-menu.tsx";
import { PhoneRoom } from "../room.tsx";
import { PhoneBlank, PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import type { DriveActions } from "./drive-actions.tsx";
import { ItemText } from "./item-row.tsx";
import { homePath } from "./paths.ts";
import { FolderTile } from "./tiles.tsx";
import "../../screens/drive/drive.css";
import "../../screens/files/files.css";
import "./drive.css";

const waitingRows = [
  [188, 96],
  [224, 120],
  [150, 84],
  [204, 108],
  [172, 92],
] as const;

export function DriveSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status">
      <span className="sr-only">{t("phoneScreens.drive.loading")}</span>
      <div aria-hidden="true">
        {waitingRows.map(([title, line]) => (
          <div key={title} className="ph-file-waiting">
            <span className="skeleton ph-file-tile" />
            <span className="ph-file-waiting-text">
              <span className="skeleton" style={{ width: title, height: 16 }} />
              <span className="skeleton" style={{ width: line, height: 13 }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DriveOffline() {
  const { t } = useI18n();
  return (
    <PhoneBlank
      icon={<CloudSlashIcon size={30} weight="bold" />}
      title={t("phoneScreens.offline")}
      text={t("phoneScreens.drive.offlineHelp")}
    />
  );
}

export function DriveFailed({ error, onRetry }: { error: unknown; onRetry: () => Promise<{ isError: boolean }> }) {
  const { t } = useI18n();
  return (
    <PhoneListError
      error={error}
      title={t("phoneScreens.drive.failed")}
      text={t("phoneScreens.drive.failedHelp")}
      onRetry={onRetry}
    />
  );
}

export function ChatFilesNote({ chats }: { chats: ChatFilesState }) {
  const { t } = useI18n();
  if (chats.error)
    return (
      <div className="ph-notice" role="alert">
        <span className="ph-grow">{t("files.chats.failed")}</span>
        <button type="button" className="ph-section-go" onClick={() => void chats.retry()}>
          {t("common.retry")}
        </button>
      </div>
    );
  return chats.waiting ? <ChatFilesComing /> : null;
}

export function ChatFilesComing() {
  const { t } = useI18n();
  return (
    <p className="ph-help ph-chats-coming" role="status">
      {t("files.chats.waiting")}
    </p>
  );
}

export function ClosedDrive({ gate }: { gate: DriveGateState }) {
  const { t } = useI18n();
  if (gate.state === "failed") return <DriveFailed error={gate.error} onRetry={gate.retry} />;
  if (gate.state === "device_revoked")
    return (
      <PhoneBlank
        icon={<LinkBreakIcon size={30} weight="bold" />}
        title={t("drive.revoked.title")}
        text={t("drive.revoked.help")}
      />
    );
  if (gate.state === "unreachable")
    return (
      <PhoneBlank
        icon={<CloudWarningIcon size={30} weight="bold" />}
        title={t("drive.unreachable.title")}
        text={t("drive.unreachable.help")}
      >
        <button type="button" className="ph-bt go" onClick={() => void gate.retry()}>
          {t("common.retry")}
        </button>
      </PhoneBlank>
    );
  return <PhoneBlank title={t("drive.notConnected.title")} text={t("drive.notConnected.help")} />;
}

export function DriveRoom({
  title,
  line,
  parent = homePath,
  top,
  actions,
  over,
  children,
}: {
  title: string;
  line?: string | null;
  parent?: string;
  top?: ReactNode;
  actions?: ReactNode;
  over?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PhoneRoom className="ph-room-bar" parent={parent} top={top} actions={actions} over={over} refreshes>
      <h1 className="ph-room-name">{title}</h1>
      {line ? <p className="ph-room-line">{line}</p> : null}
      {children}
    </PhoneRoom>
  );
}

export function DriveSection({
  id,
  title,
  count,
  to,
  all,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  to?: string | null;
  all?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const titleId = `ph-drive-${id}`;
  return (
    <section aria-labelledby={titleId} data-el={`drive-${id}`}>
      <div className="ph-section">
        <h2 id={titleId}>{title}</h2>
        {count === undefined ? null : <span className="ph-section-count num">{count}</span>}
        {to ? (
          <Link className="ph-section-go" to={to} aria-describedby={titleId} onClick={() => feel("tap")}>
            {all ?? t("phoneScreens.seeAll")}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function useFolderMenu(actions: DriveActions) {
  const words = useI18n();
  const [held, setHeld] = useState<{ folder: DriveItem; row: HeldRow } | null>(null);
  const letGo = useCallback(() => setHeld(null), []);
  const menu = held ? (
    <ItemMenu
      label={words.t("drive.more", { title: held.folder.title })}
      row={held.row}
      lifted={
        <div className="ph-item">
          <ItemText
            tile={<FolderTile folder={held.folder} />}
            title={held.folder.title}
            kind={words.t("drive.kind.folder")}
            line={folderLine(held.folder, words)}
          />
        </div>
      }
      entries={actions.folderEntries(held.folder)}
      onClose={letGo}
    />
  ) : null;
  return { hold: (folder: DriveItem, row: HeldRow) => setHeld({ folder, row }), menu };
}
