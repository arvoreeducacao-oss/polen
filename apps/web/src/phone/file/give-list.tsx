import { DownloadSimpleIcon, FileArrowDownIcon, PaperPlaneTiltIcon, PrinterIcon } from "../../components/icons.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { OpenRow } from "../rows.tsx";
import type { FileExport } from "./file-exports.ts";
import { useGiving, type Giving } from "./use-giving.ts";

export function GiveRow({ choice, onDone }: { choice: Giving; onDone: () => void }) {
  const { t } = useI18n();
  const { making, run } = useGiving(onDone);
  const step = making?.step;
  return (
    <OpenRow
      icon={step === "ready" ? PaperPlaneTiltIcon : DownloadSimpleIcon}
      label={t(step === "ready" ? "phoneScreens.file.ready" : "files.download")}
      line={
        step === "making" ? t("phoneScreens.file.making") : step === "failed" ? t("drive.item.downloadFailed") : null
      }
      acts
      disabled={step === "making"}
      onOpen={() => void run(choice)}
    />
  );
}

export function GiveList({ choices, onDone }: { choices: readonly FileExport[]; onDone: () => void }) {
  const { t } = useI18n();
  const { making, run } = useGiving(onDone);
  const busy = making?.step === "making";
  return (
    <>
      <div className="ph-sheet-rows" aria-busy={busy}>
        {choices.map((choice) => {
          const step = making?.id === choice.id ? making.step : null;
          return (
            <OpenRow
              key={choice.id}
              icon={step === "ready" ? PaperPlaneTiltIcon : choice.way === "print" ? PrinterIcon : FileArrowDownIcon}
              label={step === "ready" ? t("phoneScreens.file.ready") : t(choice.labelKey)}
              line={step === "making" ? t("phoneScreens.file.making") : t(choice.helpKey)}
              acts
              disabled={busy}
              onOpen={() => void run(choice)}
            />
          );
        })}
      </div>
      {making?.step === "failed" ? (
        <p className="ph-error" role="alert">
          {t("work.editable.exportFailed")}
        </p>
      ) : null}
    </>
  );
}
