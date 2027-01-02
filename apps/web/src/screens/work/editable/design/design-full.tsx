import { designLimits, type Design, type DesignFrame } from "@polen/shared";
import { XIcon } from "@phosphor-icons/react";
import { SparkleIcon, WarningCircleIcon } from "../../../../components/icons.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";

export type SplitRequest = { kind: "section"; name: string; targets: string[] } | { kind: "all"; targets: string[] };

export function splitRequest(
  design: Pick<Design, "frames" | "sections">,
  selected: Pick<DesignFrame, "section"> | null,
): SplitRequest {
  const sections = design.sections ?? [];
  const members = (id: string) => design.frames.filter((frame) => frame.section === id).map((frame) => frame.id);
  const chosen =
    sections.find((section) => section.id === selected?.section && members(section.id).length > 0) ??
    [...sections]
      .sort((a, b) => members(b.id).length - members(a.id).length)
      .find((section) => members(section.id).length > 0);
  if (chosen) return { kind: "section", name: chosen.name, targets: members(chosen.id) };
  return { kind: "all", targets: design.frames.map((frame) => frame.id) };
}

export function DesignFullNotice({
  frameName,
  reason,
  split,
  onAsk,
  onClose,
}: {
  frameName: string;
  reason: "count" | "size";
  split: SplitRequest | null;
  onAsk: (split: { label: string; targets: string[] }) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="design-full" role="alert">
      <div className="design-full-head">
        <WarningCircleIcon size={17} weight="bold" aria-hidden="true" />
        <b>{t("design.full.title")}</b>
        <button type="button" className="ib" aria-label={t("design.full.close")} onClick={onClose}>
          <XIcon size={14} />
        </button>
      </div>
      <p>
        {reason === "count"
          ? t("design.full.body", { name: frameName, max: designLimits.frames })
          : t("design.full.bodySize", { name: frameName })}
      </p>
      {split ? (
        <button
          type="button"
          className="btn sm p"
          onClick={() =>
            onAsk({
              label:
                split.kind === "section"
                  ? t("design.full.askLabel.section", { name: split.name })
                  : t("design.full.askLabel.all"),
              targets: split.targets,
            })
          }
        >
          <SparkleIcon size={14} />
          {t("design.full.ask")}
        </button>
      ) : null}
    </div>
  );
}
