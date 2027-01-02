import { XIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "./icons.tsx";
import {
  attachmentKind,
  attachmentSniffBytes,
  checkAttachment,
  maxAttachmentBytes,
  type AttachmentRefusal,
} from "@polen/shared";
import { ApiError } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

type Translate = ReturnType<typeof useI18n>["t"];

const megabyte = 1024 * 1024;

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < megabyte) return `${Math.round(size / 1024)} KB`;
  return `${(size / megabyte).toFixed(1)} MB`;
}

function formatLimit(bytes: number): string {
  return `${Math.round(bytes / megabyte)} MB`;
}

export async function attachmentRefusal(file: File): Promise<AttachmentRefusal | null> {
  const head =
    attachmentKind({ name: file.name, type: file.type }) === null
      ? new Uint8Array(await file.slice(0, attachmentSniffBytes).arrayBuffer())
      : null;
  return checkAttachment({ name: file.name, type: file.type, size: file.size }, head);
}

export function refusalText(t: Translate, file: File, refusal: AttachmentRefusal): string {
  if (refusal.reason === "unsupported") return t("composer.refused.unsupported", { name: file.name });
  if (refusal.reason === "old_format") {
    return t("composer.refused.oldFormat", { name: file.name, extension: refusal.newerExtension });
  }
  return t(refusal.kind === "image" ? "composer.refused.tooLargeImage" : "composer.refused.tooLarge", {
    name: file.name,
    size: formatBytes(file.size),
    limit: formatLimit(refusal.limitBytes),
  });
}

export function uploadFailureText(t: Translate, file: File, error: unknown): string {
  if (error instanceof ApiError && error.status === 413) {
    return t("composer.refused.tooLarge", {
      name: file.name,
      size: formatBytes(file.size),
      limit: formatLimit(maxAttachmentBytes),
    });
  }
  return t("composer.refused.failed", { name: file.name });
}

export function RefusedFiles({ notes, onDismiss }: { notes: string[]; onDismiss: () => void }) {
  const { t } = useI18n();
  if (notes.length === 0) return null;
  return (
    <div className="refused-files" role="alert" data-el="refused-files">
      <WarningCircleIcon size={15} className="refused-files-icon" aria-hidden="true" />
      <div className="refused-files-list">
        {notes.map((note, index) => (
          <div key={`${index}:${note}`}>{note}</div>
        ))}
      </div>
      <button type="button" className="ib refused-files-close" aria-label={t("common.close")} onClick={onDismiss}>
        <XIcon size={13} />
      </button>
    </div>
  );
}
