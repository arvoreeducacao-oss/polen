import { useState } from "react";
import type { DesignFrameChange } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";

const sideBySideNames = 22;

export function versionsOfFrame<Version extends { frames?: readonly DesignFrameChange[] }>(
  versions: readonly Version[],
  frameId: string,
): Version[] {
  return versions.filter((version) => version.frames?.some((frame) => frame.id === frameId) ?? false);
}

export function framesShown(
  frames: readonly DesignFrameChange[],
  open: boolean,
): { shown: DesignFrameChange[]; hidden: number } {
  const fitsTwo = frames.length === 2 && frames[0]!.name.length + frames[1]!.name.length <= sideBySideNames;
  if (open || frames.length === 1 || fitsTwo) return { shown: [...frames], hidden: 0 };
  return { shown: frames.slice(0, 1), hidden: frames.length - 1 };
}

export function VersionFrames({
  number,
  frames,
  openId,
  onOpen,
}: {
  number: number;
  frames: readonly DesignFrameChange[];
  openId: string | null;
  onOpen: (frame: DesignFrameChange) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { shown, hidden } = framesShown(frames, open);
  return (
    <div
      className={`drive-version-frames${open ? " open" : ""}`}
      role="group"
      aria-label={t("drive.versions.framesLabel", { number })}
    >
      {shown.map((frame) => (
        <button
          key={frame.id}
          type="button"
          className={`drive-version-frame${frame.change === "removed" ? " removed" : ""}${frame.id === openId ? " on" : ""}`}
          aria-pressed={frame.id === openId}
          title={frame.change === "removed" ? t("drive.versions.frameRemoved", { name: frame.name }) : frame.name}
          onClick={() => onOpen(frame)}
        >
          <span className="num">{frame.number}</span>
          <span className="drive-version-frame-name">{frame.name}</span>
        </button>
      ))}
      {hidden > 0 ? (
        <button type="button" className="drive-version-frame more" aria-expanded={false} onClick={() => setOpen(true)}>
          {t("drive.versions.moreFrames", { count: hidden })}
        </button>
      ) : null}
      {open ? (
        <button type="button" className="drive-version-frame more" aria-expanded={true} onClick={() => setOpen(false)}>
          {t("drive.versions.fewerFrames")}
        </button>
      ) : null}
    </div>
  );
}
