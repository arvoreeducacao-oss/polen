import { WarningCircleIcon } from "../../components/icons.tsx";
import { lazy, Suspense } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import type { DeckEditorProps } from "./deck-editor.tsx";

const DeckEditorChunk = lazy(() => import("./deck-editor.tsx"));

export function DeckEditorLoading({ mode = "expanded" }: { mode?: "panel" | "expanded" }) {
  const { t } = useI18n();
  return (
    <div className={`deck-loading ${mode}`} role="status">
      <span className="sr-only">{t("slides.editor.loading")}</span>
      {mode === "expanded" ? (
        <div className="deck-loading-rail" aria-hidden="true">
          {[0, 1, 2, 3].map((item) => (
            <span key={item} className="skeleton deck-loading-thumb" />
          ))}
        </div>
      ) : null}
      <div className="deck-loading-stage" aria-hidden="true">
        <span className="skeleton" style={{ width: 180, height: 26 }} />
        <span className="skeleton deck-loading-slide" />
      </div>
    </div>
  );
}

export function DeckUnreadable() {
  const { t } = useI18n();
  return (
    <div className="center-state" role="alert">
      <div className="box">
        <WarningCircleIcon size={22} className="muted" />
        <div style={{ fontWeight: 500 }}>{t("slides.editor.unreadable")}</div>
        <div className="sub2" style={{ maxWidth: 360, textAlign: "center" }}>
          {t("slides.editor.unreadableHelp")}
        </div>
      </div>
    </div>
  );
}

export function LazyDeckEditor(props: DeckEditorProps) {
  return (
    <Suspense fallback={<DeckEditorLoading mode={props.mode} />}>
      <DeckEditorChunk {...props} />
    </Suspense>
  );
}
