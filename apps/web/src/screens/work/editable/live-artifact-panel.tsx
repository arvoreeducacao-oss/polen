import type { ArtifactPreview } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";
import { kindLabelKey } from "../artifacts/kind.tsx";
import { ArtifactProgress } from "../motion/artifact-progress.tsx";
import { ArtifactSkeleton } from "../motion/artifact-skeleton.tsx";
import { useAppliedThemeName } from "../shared/hooks.ts";
import { KindTile } from "../shared/kind-tile.tsx";
import { MadeByChip, PanelHead } from "../shared/panel-head.tsx";
import { editableKindViewFor } from "./registry.ts";

const ignore = () => undefined;

export function LiveArtifactPanel({ preview, onClose }: { preview: ArtifactPreview; onClose: () => void }) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const entry = editableKindViewFor(preview.kind);
  const title = preview.title ?? t(kindLabelKey[preview.kind]);
  return (
    <section className="artifact-panel editable-panel live-panel" aria-label={title} aria-busy="true">
      <PanelHead
        tile={<KindTile kind={preview.kind} />}
        title={title}
        closeLabel={t("work.artifact.close")}
        onClose={onClose}
        sub={
          <>
            <MadeByChip ai />
            <span role="status">
              {preview.baseVersion === null
                ? t("work.panel.writing")
                : t("work.panel.writingVersion", { version: preview.baseVersion + 1 })}
            </span>
          </>
        }
      />
      <div className="artifact-body">
        <div className="editable-surface">
          <ArtifactProgress activity={preview.activity} fallback={t("work.editable.aiWriting")} />
          <div className="editable-editor">
            {entry ? (
              <entry.Editor
                artifactId={preview.artifactId ?? ""}
                version={preview.baseVersion ?? 0}
                title={title}
                raw={preview.content}
                readOnly
                theme={theme}
                onChange={ignore}
                onAskPolen={ignore}
                writing={{ focus: preview.focus }}
              />
            ) : (
              <ArtifactSkeleton kind={preview.kind} />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
