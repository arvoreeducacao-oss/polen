import { useI18n } from "../../lib/i18n.tsx";
import { EditableDownload } from "../../screens/work/editable/editable-surface.tsx";
import type { PanelFile } from "../../screens/work/shared/panel-place.ts";
import type { FileExport } from "./file-exports.ts";
import { GiveList } from "./give-list.tsx";

export function ExportPage({
  file,
  choices,
  onDone,
}: {
  file: Pick<PanelFile, "artifact" | "shownId" | "raw" | "writing" | "onSend">;
  choices: FileExport[];
  onDone: () => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <GiveList choices={choices} onDone={onDone} />
      <div className="ph-file-menu" role="menu" aria-label={t("video.download")}>
        <EditableDownload
          layout="list"
          artifact={file.artifact}
          shownId={file.shownId}
          raw={file.raw}
          disabled={file.writing}
          onSend={file.onSend}
        />
      </div>
    </>
  );
}
