import {
  DownloadSimpleIcon,
  FileIcon,
  FilePdfIcon,
  FileTextIcon,
  FileZipIcon,
  PresentationIcon,
  TableIcon,
  XIcon,
} from "@phosphor-icons/react";
import { PictureIcon } from "./icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { attachmentKind, type AttachmentKind, type FileCover } from "@polen/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { formatBytes } from "./attachment-refusals.tsx";
import { maxPdfCoverBytes, pdfCover } from "./pdf-cover.ts";
import "./attachment-preview.css";

export type AttachedFile = { id: string; name: string; mime: string; size: number };

const kindIcons: Record<AttachmentKind, typeof FileIcon> = {
  image: PictureIcon,
  pdf: FilePdfIcon,
  word: FileTextIcon,
  spreadsheet: TableIcon,
  presentation: PresentationIcon,
  zip: FileZipIcon,
  text: FileTextIcon,
};

const kindsWithText: ReadonlySet<AttachmentKind | null> = new Set<AttachmentKind>([
  "word",
  "spreadsheet",
  "presentation",
  "zip",
  "text",
]);

export function attachedFileUrl(file: { id: string }): string {
  return `/api/files/${encodeURIComponent(file.id)}`;
}

export function attachedFileKind(file: { name: string; mime: string }): AttachmentKind | null {
  return attachmentKind({ name: file.name, type: file.mime });
}

function PictureViewer({ file, onClose }: { file: AttachedFile; onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="picture-viewer"
      aria-label={file.name}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className="picture-viewer-bar">
        <span className="picture-viewer-name">{file.name}</span>
        <a
          className="ib"
          href={attachedFileUrl(file)}
          download={file.name}
          aria-label={t("attachment.download", { name: file.name })}
        >
          <DownloadSimpleIcon size={18} />
        </a>
        <button type="button" className="ib" aria-label={t("common.close")} onClick={() => dialog.current?.close()}>
          <XIcon size={18} />
        </button>
      </div>
      <img src={attachedFileUrl(file)} alt={file.name} />
    </dialog>,
    document.body,
  );
}

export function AttachedPicture({ file, className }: { file: AttachedFile; className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <AttachedFileCard file={file} />;
  return (
    <>
      <button
        type="button"
        className={className ? `att-picture ${className}` : "att-picture"}
        title={file.name}
        aria-label={t("attachment.open", { name: file.name })}
        onClick={() => setOpen(true)}
      >
        <img src={attachedFileUrl(file)} alt={file.name} draggable={false} onError={() => setFailed(true)} />
      </button>
      {open ? <PictureViewer file={file} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function CoverPage({ cover, kind }: { cover: FileCover; kind: AttachmentKind | null }) {
  if (cover.rows.length > 0) {
    return (
      <span className="att-cover-page">
        {cover.rows.map((row, index) => (
          <span key={index} className="att-cover-row">
            {row.map((cell, column) => (
              <span key={column}>{cell}</span>
            ))}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className="att-cover-page" data-kind={kind ?? undefined}>
      {cover.lines.map((line, index) => (
        <span key={index} className="att-cover-line">
          {line}
        </span>
      ))}
    </span>
  );
}

function AttachedFileCover({ file, kind }: { file: AttachedFile; kind: AttachmentKind | null }) {
  const page = useQuery({
    queryKey: ["attachment-cover", file.id, "pdf"],
    queryFn: () => pdfCover(attachedFileUrl(file)),
    enabled: kind === "pdf" && file.size <= maxPdfCoverBytes,
    staleTime: Infinity,
    retry: false,
  });
  const text = useQuery({
    queryKey: ["attachment-cover", file.id, "text"],
    queryFn: async () => (await api.fileCover(file.id)).cover,
    enabled: kindsWithText.has(kind),
    staleTime: Infinity,
    retry: false,
  });
  const Icon = kind ? kindIcons[kind] : FileIcon;
  const cover = text.data;
  const shown = cover && (cover.lines.length > 0 || cover.rows.length > 0) ? cover : null;
  return (
    <span className="att-cover" data-kind={kind ?? "other"} aria-hidden="true">
      {page.data ? (
        <img src={page.data} alt="" draggable={false} />
      ) : shown ? (
        <CoverPage cover={shown} kind={kind} />
      ) : (
        <Icon size={22} />
      )}
    </span>
  );
}

export function AttachedFileWords({ file }: { file: AttachedFile }) {
  const { t } = useI18n();
  const kind = attachedFileKind(file);
  const extension = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1]?.toUpperCase();
  const type = kind === "text" ? (extension ?? t("attachment.kind.text")) : t(`attachment.kind.${kind ?? "other"}`);
  return (
    <span className="att-words">
      <span className="att-name" title={file.name}>
        {file.name}
      </span>
      <span className="att-meta num">
        {type} · {formatBytes(file.size)}
      </span>
    </span>
  );
}

export function AttachedFileCard({ file, children }: { file: AttachedFile; children?: ReactNode }) {
  return (
    <>
      <AttachedFileCover file={file} kind={attachedFileKind(file)} />
      <AttachedFileWords file={file} />
      {children}
    </>
  );
}

export function AttachmentLink({ file, className }: { file: AttachedFile; className?: string }) {
  if (attachedFileKind(file) === "image") return <AttachedPicture file={file} className={className} />;
  return (
    <a
      className={className ? `att-card ${className}` : "att-card"}
      href={attachedFileUrl(file)}
      target="_blank"
      rel="noreferrer"
    >
      <AttachedFileCard file={file} />
    </a>
  );
}

export function MessageAttachments({ files }: { files: AttachedFile[] }) {
  if (files.length === 0) return null;
  const pictures = files.filter((file) => attachedFileKind(file) === "image");
  const others = files.filter((file) => attachedFileKind(file) !== "image");
  return (
    <>
      {pictures.length > 0 ? (
        <div className="msg-pictures" data-count={pictures.length === 1 ? "one" : "many"}>
          {pictures.map((file) => (
            <AttachmentLink key={file.id} file={file} />
          ))}
        </div>
      ) : null}
      {others.length > 0 ? (
        <div className="msg-files">
          {others.map((file) => (
            <AttachmentLink key={file.id} file={file} />
          ))}
        </div>
      ) : null}
    </>
  );
}

export function AttachmentChip({
  file,
  leaving = false,
  onRemove,
  onLeft,
}: {
  file: AttachedFile;
  leaving?: boolean;
  onRemove: () => void;
  onLeft?: () => void;
}) {
  const { t } = useI18n();
  const picture = attachedFileKind(file) === "image";
  return (
    <span
      className={`${picture ? "att-tile" : "att-card"} att-chip${leaving ? " leaving" : ""}`}
      onAnimationEnd={(event) => {
        if (event.animationName === "chip-out") onLeft?.();
      }}
    >
      {picture ? <AttachedPicture file={file} /> : <AttachedFileCard file={file} />}
      <button
        type="button"
        className="att-remove"
        aria-label={t("attachment.remove", { name: file.name })}
        disabled={leaving}
        onClick={onRemove}
      >
        <XIcon size={12} />
      </button>
    </span>
  );
}
