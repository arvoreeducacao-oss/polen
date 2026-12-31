import type { MessagePart } from "@polen/shared";
import { AttachmentLink } from "../../components/attachment-preview.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import "./analysis.css";

type Attachment = Extract<MessagePart, { type: "attachment" }>;

export function AssistantAttachment({ part }: { part: Attachment }) {
  const { t } = useI18n();
  const href = `/api/files/${encodeURIComponent(part.fileId)}`;
  if (part.mime === "image/png" || part.mime === "image/jpeg") {
    return (
      <a className="analysis-chart" href={href} target="_blank" rel="noreferrer">
        <img src={href} alt={t("analysis.chart", { name: part.name })} loading="lazy" />
      </a>
    );
  }
  return (
    <AttachmentLink
      className="analysis-file"
      file={{ id: part.fileId, name: part.name, mime: part.mime, size: part.size }}
    />
  );
}
