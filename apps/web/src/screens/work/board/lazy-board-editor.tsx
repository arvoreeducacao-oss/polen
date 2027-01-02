import { ArrowClockwiseIcon, WarningCircleIcon } from "../../../components/icons.tsx";
import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { ArtifactSkeleton } from "../motion/artifact-skeleton.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import type { BoardEditorProps } from "./board-editor.tsx";

function loadEditor() {
  return lazy(() => import("./board-editor.tsx"));
}

class LoadBoundary extends Component<
  { fallback: (retry: () => void) => ReactNode; onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback(() => {
      this.setState({ failed: false });
      this.props.onRetry();
    });
  }
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="center-state board-state" role="alert">
      <div className="box">
        <WarningCircleIcon size={22} className="muted" />
        <div style={{ fontWeight: 500 }}>{t("board.loadFailed")}</div>
        <button className="btn sm" onClick={onRetry}>
          <ArrowClockwiseIcon size={14} />
          {t("board.retry")}
        </button>
      </div>
    </div>
  );
}

export function LazyBoardEditor(props: BoardEditorProps) {
  const { t } = useI18n();
  const [Editor, setEditor] = useState(loadEditor);
  return (
    <LoadBoundary onRetry={() => setEditor(loadEditor)} fallback={(retry) => <LoadFailed onRetry={retry} />}>
      <Suspense
        fallback={
          <div className="board-state">
            <ArtifactSkeleton kind="board" label={t("board.loading")} />
          </div>
        }
      >
        <Editor {...props} />
      </Suspense>
    </LoadBoundary>
  );
}
