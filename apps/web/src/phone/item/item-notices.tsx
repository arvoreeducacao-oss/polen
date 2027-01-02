import { ArrowsMergeIcon } from "@phosphor-icons/react";
import { CloudSlashIcon, WifiSlashIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { CopyChanges, copyText, type PendingCopy } from "../../screens/drive/copy-notice.tsx";
import { modelWorkLabel, offlineSince, type DocumentRoomState } from "../../screens/drive/document-room.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";

type OpenRoom = Exclude<DocumentRoomState, { state: "off" }>;

function Notice({ icon, act, children }: { icon: ReactNode; act?: ReactNode; children: ReactNode }) {
  return (
    <div className="ph-notice" role="status">
      {icon}
      <span className="ph-grow">{children}</span>
      {act}
    </div>
  );
}

function NoticeAct({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="ph-section-go"
      disabled={disabled}
      onClick={() => {
        feel("tap");
        onClick();
      }}
    >
      {label}
    </button>
  );
}

function RoomNotice({ room }: { room: OpenRoom }) {
  const words = useI18n();
  const { t } = words;
  const [stopping, setStopping] = useState<string | null>(null);
  const cut = <WifiSlashIcon size={20} weight="bold" aria-hidden="true" />;
  if (room.locked && room.offlineMs !== null)
    return (
      <Notice icon={cut} act={<NoticeAct label={t("drive.room.offline.retry")} onClick={room.retry} />}>
        {offlineSince(room.offlineMs, words)} {t("drive.room.offline.readOnly")}
        {room.pending ? ` ${t("drive.room.offline.pending")}` : null}
      </Notice>
    );
  if (room.reconnecting) return <Notice icon={cut}>{t("drive.room.reconnecting")}</Notice>;
  if (room.state !== "ready" || !room.modelWork) return null;
  const work = room.modelWork;
  const stops = stopping === work.round;
  return (
    <Notice
      icon={<span className="ph-spin" aria-hidden="true" />}
      act={
        room.binding.canWrite && !room.locked ? (
          <NoticeAct
            label={t(stops ? "drive.room.model.stopping" : "drive.room.model.stop")}
            disabled={stops}
            onClick={() => {
              setStopping(work.round);
              room.stopModel(work.round);
            }}
          />
        ) : null
      }
    >
      {modelWorkLabel(work, t)}
    </Notice>
  );
}

function CopySheet({ pending, onClose }: { pending: PendingCopy; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet
      title={t("drive.copy.compareTitle")}
      sub={t("drive.copy.kept")}
      foot={(close) => (
        <div className="ph-pair ph-item-pair">
          <button
            type="button"
            className="ph-bt"
            onClick={() => {
              feel("tap");
              pending.notNow();
              close();
            }}
          >
            {t("drive.copy.notNow")}
          </button>
          <button
            type="button"
            className="ph-bt go wide"
            onClick={() => {
              pending.bring();
              feel("done");
              close();
            }}
          >
            {t(copyText[pending.kind].bring)}
          </button>
        </div>
      )}
      onClose={onClose}
    >
      <div className="ph-copy">
        <CopyChanges pending={pending} />
      </div>
    </Sheet>
  );
}

function CopyNotice({ pending }: { pending: PendingCopy }) {
  const { t, plural } = useI18n();
  const [comparing, setComparing] = useState(false);
  return (
    <>
      <Notice
        icon={<ArrowsMergeIcon size={20} weight="bold" aria-hidden="true" />}
        act={<NoticeAct label={t("drive.copy.compare")} onClick={() => setComparing(true)} />}
      >
        {plural(copyText[pending.kind].pending, pending.mine.length, { date: pending.date })}
      </Notice>
      {comparing ? <CopySheet pending={pending} onClose={() => setComparing(false)} /> : null}
    </>
  );
}

export function ItemNotices({
  keptAt,
  room,
  copy,
}: {
  keptAt: string | null;
  room: DocumentRoomState;
  copy: PendingCopy | null;
}) {
  const { t, relativeTime } = useI18n();
  return (
    <>
      {keptAt ? (
        <Notice icon={<CloudSlashIcon size={20} weight="bold" aria-hidden="true" />}>
          {t("phoneScreens.item.offlineCopy", { when: relativeTime(keptAt) })}
        </Notice>
      ) : null}
      {room.state === "off" ? null : <RoomNotice room={room} />}
      {copy ? <CopyNotice pending={copy} /> : null}
    </>
  );
}
