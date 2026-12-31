import "./motion.css";
import { artifactActivityFraction, type ArtifactActivity, type ArtifactActivityCode } from "@polen/shared";
import type { MessageKey, Vars } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";

type ActivityLabels = { plain: MessageKey; step?: MessageKey; stepOf?: MessageKey };

const activityLabels: Record<ArtifactActivityCode, ActivityLabels> = {
  writing_document: { plain: "motion.activity.writingDocument" },
  writing_section: {
    plain: "motion.activity.writingDocument",
    step: "motion.activity.writingSection",
    stepOf: "motion.activity.writingSectionOf",
  },
  drawing_board: { plain: "motion.activity.drawingBoard" },
  drawing_shape: {
    plain: "motion.activity.drawingBoard",
    step: "motion.activity.drawingShape",
    stepOf: "motion.activity.drawingShapeOf",
  },
  filling_sheet: { plain: "motion.activity.fillingSheet" },
  filling_row: {
    plain: "motion.activity.fillingSheet",
    step: "motion.activity.fillingRow",
    stepOf: "motion.activity.fillingRowOf",
  },
  building_slides: { plain: "motion.activity.buildingSlides" },
  building_slide: {
    plain: "motion.activity.buildingSlides",
    step: "motion.activity.buildingSlide",
    stepOf: "motion.activity.buildingSlideOf",
  },
  drawing_frame: {
    plain: "motion.activity.drawingDesign",
    step: "motion.activity.drawingFrame",
    stepOf: "motion.activity.drawingFrameOf",
  },
  making_scene: {
    plain: "motion.activity.makingVideo",
    step: "motion.activity.makingScene",
    stepOf: "motion.activity.makingSceneOf",
  },
  saving: { plain: "motion.activity.saving" },
};

export function activityMessage(activity: ArtifactActivity): { key: MessageKey; vars?: Vars } {
  const labels = activityLabels[activity.code];
  const { current, total } = activity;
  if (current !== null && total !== null && labels.stepOf) {
    return { key: labels.stepOf, vars: { current: Math.min(current, total), total } };
  }
  if (current !== null && labels.step) return { key: labels.step, vars: { current } };
  return { key: labels.plain };
}

export function ArtifactProgress({ activity, fallback }: { activity: ArtifactActivity | null; fallback: string }) {
  const { t } = useI18n();
  const message = activity ? activityMessage(activity) : null;
  const label = message ? t(message.key, message.vars) : fallback;
  const fraction = activity ? artifactActivityFraction(activity) : null;
  return (
    <div className="artifact-progress" role="status" aria-live="polite">
      <span className="working-orb" aria-hidden="true" />
      <span key={label} className="artifact-progress-label shimmer-text">
        {label}
      </span>
      <span className="artifact-progress-track" aria-hidden="true">
        <span
          className={`artifact-progress-bar${fraction === null ? " indeterminate" : ""}`}
          style={fraction === null ? undefined : { transform: `scaleX(${fraction})` }}
        />
      </span>
    </div>
  );
}
