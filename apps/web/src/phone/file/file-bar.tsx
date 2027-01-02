import { DotsThreeIcon, PlayIcon } from "@phosphor-icons/react";
import { ArrowSquareOutIcon, CornersOutIcon, ExportIcon } from "../../components/icons.tsx";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { Presentation } from "../../screens/work/editable/editable-surface.tsx";
import { editableKindViewFor } from "../../screens/work/editable/registry.ts";
import type { PanelFile } from "../../screens/work/shared/panel-place.ts";
import { useFileShare } from "../../screens/work/shared/panel-head.tsx";
import { SaveAndShare } from "../share/share-target.tsx";
import { PhoneStage } from "../slides/presenter-view.tsx";
import { feel } from "../touch.ts";
import { FileMore, type FileMorePage } from "./file-more.tsx";

export function FileFoot({ children }: { children: ReactNode }) {
  return <div className="ph-file-foot">{children}</div>;
}

export function FileBar({ file }: { file: PanelFile }) {
  const { t } = useI18n();
  const { artifact, openVersions, onVersionsOpened } = file;
  const { ready, settled, openTo, item } = useFileShare(artifact);
  const [more, setMore] = useState<FileMorePage | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const entry = editableKindViewFor(artifact.kind);
  const Presenter = entry?.Presenter ?? null;
  useEffect(() => {
    if (!openVersions) return;
    setMore("versions");
    onVersionsOpened?.();
  }, [openVersions, onVersionsOpened]);

  const shareFile = () => {
    feel("tap");
    setSharing(true);
  };
  const shareLabel = t("drive.share.button");
  return (
    <>
      <div className="ph-file-bar">
        {Presenter ? (
          <button
            type="button"
            className="ph-bt go wide"
            onClick={() => {
              feel("tap");
              setPresenting(true);
            }}
          >
            {entry?.watched ? (
              <CornersOutIcon size={20} weight="bold" aria-hidden="true" />
            ) : (
              <PlayIcon size={20} weight="fill" aria-hidden="true" />
            )}
            {t(entry?.watched ? "video.fullScreen" : "work.editable.present")}
          </button>
        ) : ready ? (
          <button type="button" className="ph-bt go wide" disabled={!settled} onClick={shareFile}>
            <ExportIcon size={20} weight="bold" aria-hidden="true" />
            {shareLabel}
          </button>
        ) : (
          <Link className="ph-bt go wide" to={openTo} onClick={() => feel("tap")}>
            <ArrowSquareOutIcon size={20} weight="bold" aria-hidden="true" />
            {t("work.panel.openInFiles")}
          </Link>
        )}
        {Presenter && ready ? (
          <button type="button" className="ph-bt round" aria-label={shareLabel} disabled={!settled} onClick={shareFile}>
            <ExportIcon size={22} weight="bold" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="ph-bt round"
          aria-label={t("phoneScreens.file.more")}
          aria-haspopup="dialog"
          onClick={() => {
            feel("tap");
            setMore("all");
          }}
        >
          <DotsThreeIcon size={24} weight="bold" aria-hidden="true" />
        </button>
      </div>
      {more ? <FileMore file={file} first={more} openTo={openTo} onClose={() => setMore(null)} /> : null}
      {presenting && Presenter ? (
        <PhoneStage>
          <Presentation
            Presenter={Presenter}
            title={artifact.title}
            raw={file.raw}
            startTarget={file.startTarget}
            onExit={() => setPresenting(false)}
          />
        </PhoneStage>
      ) : null}
      {sharing ? (
        <SaveAndShare
          target={{ kind: "artifact", id: artifact.id, title: artifact.title }}
          item={item}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </>
  );
}
