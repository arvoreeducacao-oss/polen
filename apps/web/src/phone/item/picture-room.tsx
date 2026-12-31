import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { DriveBlobRef, DriveItem } from "@polen/shared";
import { Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { useDriveItem, useDriveList, useDriveVersion } from "../../screens/drive/api.ts";
import { filePreview, useDriveMediaUrl } from "../../screens/drive/item-screen.tsx";
import { categoryFromName } from "../../screens/files/my-files.ts";
import { useLeave } from "../leave.ts";
import { PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { PictureStage } from "./picture-stage.tsx";
import { besideOf, type PictureEnd, type PictureStep } from "./picture-view.ts";

const heaviestBeside = 8 * 1024 * 1024;
const slideMs = 180;

export function picturesOf(items: readonly DriveItem[]): DriveItem[] {
  return items
    .filter((item) => item.kind === "file" && categoryFromName(item.title) === "image")
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

function BesidePicture({ itemId, blob, side }: { itemId: string; blob: DriveBlobRef; side: PictureStep }) {
  const media = useDriveMediaUrl(itemId, blob, true);
  return (
    <div className="ph-picture-beside" data-side={side} aria-hidden="true">
      {media.url ? <img src={media.url} alt="" draggable={false} /> : null}
    </div>
  );
}

function Beside({ item, side }: { item: DriveItem; side: PictureStep }) {
  const known = useDriveItem(item.id).data;
  const manifest = useDriveVersion(item.id, known?.currentVersion ?? 0).data?.manifest;
  const blob = manifest?.kind === "file" ? manifest.blob : null;
  if (!blob || filePreview(blob) !== "image" || blob.size > heaviestBeside) return null;
  return <BesidePicture itemId={item.id} blob={blob} side={side} />;
}

export function PictureRoom({ item, file, back }: { item: DriveItem; file: DriveBlobRef; back: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { state } = useLocation();
  const leave = useLeave(back);
  const offline = useOffline();
  const media = useDriveMediaUrl(item.id, file, true);
  const list = useDriveList(item.parentId, !offline && !item.offlineCopyOf);
  const { before, after } = useMemo(() => besideOf(picturesOf(list.data ?? []), item.id), [list.data, item.id]);
  const go = useCallback(
    (next: DriveItem) => {
      feel("pick");
      void navigate(`/drive/i/${next.id}`, { replace: true, state });
    },
    [navigate, state],
  );
  const [chosen, setChosen] = useState<DriveItem | null>(null);
  useEffect(() => {
    if (!chosen) return;
    const timer = window.setTimeout(() => go(chosen), slideMs);
    return () => window.clearTimeout(timer);
  }, [chosen, go]);
  const end = (way: Exclude<PictureEnd, "stay">) => {
    if (way === "close") leave();
    else setChosen(way === "before" ? before : after);
  };
  if (media.isLoading) return <Loading />;
  if (media.error)
    return (
      <PhoneListError
        error={media.error}
        title={t("phoneScreens.item.failed")}
        text={t("phoneScreens.item.failedHelp")}
        onRetry={() => media.refetch()}
      />
    );
  return (
    <>
      <PictureStage
        src={media.url}
        name={file.name}
        steps={{ before: before !== null, after: after !== null }}
        beside={
          media.url ? (
            <>
              {before ? <Beside item={before} side="before" /> : null}
              {after ? <Beside item={after} side="after" /> : null}
            </>
          ) : null
        }
        onEnd={end}
      />
      {before ? (
        <button type="button" className="sr-only" onClick={() => go(before)}>
          {t("phoneScreens.item.pictureBefore")}
        </button>
      ) : null}
      {after ? (
        <button type="button" className="sr-only" onClick={() => go(after)}>
          {t("phoneScreens.item.pictureAfter")}
        </button>
      ) : null}
    </>
  );
}
