import type { Design, DesignFrame } from "@polen/shared";
import { CircleNotchIcon, FilePdfIcon } from "@phosphor-icons/react";
import { ExportIcon, FileCodeIcon, PictureIcon } from "../../../../components/icons.tsx";
import { useState } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { imageLoaderFor, type LoadDeckImage } from "../../../slides/images.ts";
import { printHtml, saveBlob } from "../../artifacts/export.ts";
import { usePopover } from "../../shared/hooks.ts";
import { useEditableImageSource } from "../images.tsx";

type FrameExport = "png" | "pdf" | "html";

export async function exportFrame(
  kind: FrameExport,
  design: Design,
  frame: DesignFrame,
  title: string,
  loadImage?: LoadDeckImage,
): Promise<void> {
  const exports = await import("./design-export.ts");
  if (kind === "png") {
    const assets = await exports.designExportAssets(design, { loadImage });
    saveBlob(exports.frameFileName(title, frame, "png"), await exports.frameImage(design, frame, assets));
    return;
  }
  if (kind === "pdf") {
    await printHtml(await exports.designPrintHtml(design, [frame], { title: `${title} · ${frame.name}`, loadImage }));
    return;
  }
  const html = await exports.designFrameHtml(design, frame, { title: `${title} · ${frame.name}`, loadImage });
  saveBlob(exports.frameFileName(title, frame, "html"), new Blob([html], { type: "text/html" }));
}

const options: {
  kind: FrameExport;
  label: "design.frameExport.png" | "design.frameExport.pdf" | "design.frameExport.html";
}[] = [
  { kind: "png", label: "design.frameExport.png" },
  { kind: "pdf", label: "design.frameExport.pdf" },
  { kind: "html", label: "design.frameExport.html" },
];

function OptionIcon({ kind }: { kind: FrameExport }) {
  if (kind === "png") return <PictureIcon size={16} className="menu-icon" />;
  if (kind === "pdf") return <FilePdfIcon size={16} className="menu-icon" />;
  return <FileCodeIcon size={16} className="menu-icon" />;
}

export function FrameExportMenu({ design, frame, title }: { design: Design; frame: DesignFrame; title: string }) {
  const { t } = useI18n();
  const imageSource = useEditableImageSource();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const [busy, setBusy] = useState<FrameExport | null>(null);
  const [failed, setFailed] = useState(false);
  const run = async (kind: FrameExport) => {
    setBusy(kind);
    setFailed(false);
    try {
      await exportFrame(kind, design, frame, title, imageLoaderFor(imageSource));
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className="design-bar-button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("design.frameExport")}
        aria-label={t("design.frameExport")}
        onClick={() => setOpen((value) => !value)}
      >
        <ExportIcon size={14} />
      </button>
      {open ? (
        <div className="pop design-export-menu" role="menu">
          {options.map((option) => (
            <button
              key={option.kind}
              className="menu-row"
              role="menuitem"
              disabled={busy !== null}
              onClick={() => void run(option.kind)}
            >
              {busy === option.kind ? (
                <CircleNotchIcon size={16} className="menu-icon spin" />
              ) : (
                <OptionIcon kind={option.kind} />
              )}
              <span className="menu-title">{t(option.label)}</span>
            </button>
          ))}
          {failed ? (
            <p className="menu-help design-export-failed" role="alert">
              {t("design.frameExport.failed")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
