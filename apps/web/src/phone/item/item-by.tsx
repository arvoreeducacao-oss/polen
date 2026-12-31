import { useMemo } from "react";
import type { DriveBlobRef, DriveItem, DriveItemStatus, DriveMe } from "@polen/shared";
import { useMyPicture } from "../../components/company-person-avatar.tsx";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveFileText } from "../../screens/drive/api.ts";
import { statusName } from "../../screens/drive/status.tsx";
import { personOf } from "../../screens/files/my-files.ts";
import { opensWithTitle } from "./item-shape.ts";

export function useItemBy(item: DriveItem, me: DriveMe) {
  const { t, relativeTime } = useI18n();
  const mine = useMyPicture();
  const person = personOf({ drive: item }, "editor", me.id) ?? personOf({ drive: item }, "owner", me.id);
  const name = person?.you ? t("drive.owner.you") : (person?.name ?? t("drive.owner.someone"));
  return {
    seed: person?.you ? me.id : (person?.id ?? null),
    name: person?.you ? (me.name ?? me.email) : name,
    picture: person?.you ? mine : (person?.picture ?? null),
    line: `${name} · ${relativeTime(item.updatedAt)}`,
  };
}

export function StatusMark({ status }: { status: DriveItemStatus }) {
  const { t } = useI18n();
  return (
    <span className="ph-state">
      <span className={`ph-state-dot ${status}`} aria-hidden="true" />
      {t(statusName[status])}
    </span>
  );
}

export function DocumentLead({
  shell,
  me,
  itemId,
  content,
  version,
}: {
  shell: DriveItem;
  me: DriveMe;
  itemId: string;
  content: DriveBlobRef;
  version: number | null;
}) {
  const { t } = useI18n();
  const by = useItemBy(shell, me);
  const raw = useDriveFileText(itemId, content, true).data;
  const repeated = useMemo(() => opensWithTitle(raw, shell.title), [raw, shell.title]);
  return (
    <header className="ph-item-lead">
      {repeated ? null : <h1>{shell.title}</h1>}
      <div className="ph-item-by">
        {version === null ? (
          <>
            <PersonAvatar seed={by.seed} name={by.name} picture={by.picture} className="av" />
            <span className="ph-grow ph-cut">{by.line}</span>
            {shell.status ? <StatusMark status={shell.status} /> : null}
          </>
        ) : (
          <span className="ph-grow num">{t("drive.versions.label", { number: version })}</span>
        )}
      </div>
    </header>
  );
}
