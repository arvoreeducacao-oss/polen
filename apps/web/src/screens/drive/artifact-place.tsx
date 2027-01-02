import { BuildingsIcon, LockSimpleIcon, UsersIcon } from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { Link } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { driveHomePath } from "../files/places.ts";
import { readersOf } from "../files/my-files.ts";
import { useDriveItem, useDriveLink, useDriveStatus } from "./api.ts";

export function ArtifactPlace({ artifactId }: { artifactId: string }) {
  const { t, plural } = useI18n();
  const status = useDriveStatus();
  const ready = status.data?.state === "ready";
  const link = useDriveLink("artifact", artifactId, ready);
  const item = useDriveItem(ready ? link.data?.itemId : undefined);
  const parent = useDriveItem(item.data?.parentId ?? undefined);
  const saved = item.data;
  if (!ready || !saved) return null;
  const readers = readersOf(saved);
  const count = readers?.count ?? 0;
  const inFolder = saved.parentId !== null;
  return (
    <span className="artifact-place">
      <Link
        to={inFolder ? `/drive/f/${saved.parentId}` : driveHomePath}
        className="artifact-place-where"
        title={t("files.openPlace")}
      >
        {inFolder ? <FolderIcon size={12} aria-hidden="true" /> : <FolderIcon size={12} aria-hidden="true" />}
        <span>{inFolder ? (parent.data?.title ?? t("drive.kind.folder")) : t("files.title")}</span>
      </Link>
      <span className="artifact-place-who">
        {readers?.company ? (
          <BuildingsIcon size={12} aria-hidden="true" />
        ) : count > 0 ? (
          <UsersIcon size={12} aria-hidden="true" />
        ) : (
          <LockSimpleIcon size={12} aria-hidden="true" />
        )}
        {readers?.company
          ? t("files.readers.company")
          : count > 0
            ? plural("files.readers.more", count)
            : t("files.readers.onlyYou")}
      </span>
    </span>
  );
}
