import { WarningCircleIcon } from "../../../components/icons.tsx";
import { Component, Suspense, lazy, useCallback, useMemo, type ComponentType, type ReactNode } from "react";
import {
  parseEditableContent,
  serializeEditableContent,
  type ArtifactSelection,
  type EditableArtifactKind,
  type EditableContent,
  type EditableKindSpec,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";
import { ArtifactSkeleton } from "../motion/artifact-skeleton.tsx";
import type { ChangePhase } from "../motion/change-highlight.ts";
import type { DocumentRoomBinding } from "./document/document-room.ts";
import type { EditableImageSource } from "./images.tsx";

export type ChangeMark = { targets: readonly string[]; phase: ChangePhase };

export type EditableEditorProps<Content> = {
  artifactId: string;
  version: number;
  title: string;
  content: Content;
  readOnly: boolean;
  opening?: boolean;
  theme: "light" | "dark";
  onChange: (content: Content) => void;
  onAskPolen: ((selection: ArtifactSelection, text?: string) => void) | null;
  onFocusTarget?: (target: string | null) => void;
  changed?: ChangeMark | null;
  writing?: { focus: string | null } | null;
  madeByPolen?: boolean;
  room?: DocumentRoomBinding | null;
};

export type EditableExportContext = {
  artifactId: string;
  title: string;
  theme: "light" | "dark";
  imageSource?: EditableImageSource;
};

export type EditableExportDelivery = "download" | "print";

export type EditableExporter<Content> = {
  id: string;
  extension: string;
  mediaType: string;
  labelKey: MessageKey;
  helpKey: MessageKey;
  delivery?: EditableExportDelivery;
  build: () => Promise<{ default: (content: Content, context: EditableExportContext) => Promise<Blob> }>;
};

export type EditablePresenterProps<Content> = {
  title: string;
  content: Content;
  theme: "light" | "dark";
  startTarget: string | null;
  onExit: () => void;
};

export type EditableDownloadProps = {
  layout?: "menu" | "list";
  artifactId: string;
  title: string;
  raw: string;
  disabled: boolean;
  onSend: ((text: string) => Promise<void>) | null;
};

export type EditableKindView<Content extends EditableContent> = {
  spec: EditableKindSpec<Content>;
  editor: () => Promise<{ default: ComponentType<EditableEditorProps<Content>> }>;
  exporters: EditableExporter<Content>[];
  presenter?: () => Promise<{ default: ComponentType<EditablePresenterProps<Content>> }>;
  download?: () => Promise<{ default: ComponentType<EditableDownloadProps> }>;
  watched?: boolean;
  diffText?: (content: Content) => string;
  changedTargets?: (previous: Content, next: Content) => string[];
};

export type StoredEditorProps = Omit<EditableEditorProps<never>, "content" | "onChange" | "changed"> & {
  raw: string;
  onChange: (raw: string) => void;
  previousRaw?: string | null;
  changePhase?: ChangePhase | null;
};

export type StoredExporter = Omit<EditableExporter<never>, "build" | "delivery"> & {
  delivery: EditableExportDelivery;
  run: (raw: string, context: EditableExportContext) => Promise<Blob>;
};

export type StoredPresenterProps = Omit<EditablePresenterProps<never>, "content"> & { raw: string };

export type EditableKindEntry = {
  kind: EditableArtifactKind;
  preload: () => void;
  Editor: ComponentType<StoredEditorProps>;
  exporters: StoredExporter[];
  Presenter: ComponentType<StoredPresenterProps> | null;
  Download: ComponentType<EditableDownloadProps> | null;
  watched: boolean;
  diffText: ((raw: string) => string | null) | null;
};

function EditorProblem({ children }: { children: ReactNode }) {
  return (
    <div className="center-state" role="alert">
      <div className="box">
        <WarningCircleIcon size={22} className="muted" />
        <p className="sub2">{children}</p>
      </div>
    </div>
  );
}

class EditorBoundary extends Component<
  { content: string; fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidUpdate(previous: { content: string }) {
    if (this.state.failed && previous.content !== this.props.content) this.setState({ failed: false });
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function UnsupportedKind() {
  const { t } = useI18n();
  return <EditorProblem>{t("work.editable.unsupported")}</EditorProblem>;
}

export function defineEditableKindView<Content extends EditableContent>(
  view: EditableKindView<Content>,
): EditableKindEntry {
  const LazyEditor = lazy(view.editor);

  function Editor({ raw, onChange, previousRaw = null, changePhase = null, ...rest }: StoredEditorProps) {
    const { t } = useI18n();
    const parsed = useMemo(() => parseEditableContent(view.spec, raw), [raw]);
    const change = useCallback((content: Content) => onChange(serializeEditableContent(content)), [onChange]);
    const targets = useMemo(() => {
      if (!view.changedTargets || previousRaw === null || !parsed.ok) return null;
      const previous = parseEditableContent(view.spec, previousRaw);
      return previous.ok ? view.changedTargets(previous.content, parsed.content) : null;
    }, [parsed, previousRaw]);
    if (!parsed.ok) return <EditorProblem>{t("work.editable.invalid")}</EditorProblem>;
    const changed = targets && targets.length > 0 && changePhase ? { targets, phase: changePhase } : null;
    return (
      <EditorBoundary content={raw} fallback={<EditorProblem>{t("work.editable.invalid")}</EditorProblem>}>
        <Suspense fallback={<ArtifactSkeleton kind={view.spec.kind} />}>
          <LazyEditor
            {...rest}
            content={parsed.content}
            onChange={change}
            changed={changed}
            madeByPolen={changePhase === "on"}
          />
        </Suspense>
      </EditorBoundary>
    );
  }

  const exporters = view.exporters.map(({ build, delivery, ...exporter }): StoredExporter => ({
    ...exporter,
    delivery: delivery ?? "download",
    run: async (raw, context) => {
      const parsed = parseEditableContent(view.spec, raw);
      if (!parsed.ok) throw new Error(parsed.message);
      const { default: exportContent } = await build();
      return exportContent(parsed.content, context);
    },
  }));

  const LazyPresenter = view.presenter ? lazy(view.presenter) : null;

  function Presenter({ raw, ...rest }: StoredPresenterProps) {
    const { t } = useI18n();
    const parsed = useMemo(() => parseEditableContent(view.spec, raw), [raw]);
    if (!LazyPresenter) return null;
    if (!parsed.ok) return <EditorProblem>{t("work.editable.invalid")}</EditorProblem>;
    return (
      <Suspense fallback={<ArtifactSkeleton kind={view.spec.kind} />}>
        <LazyPresenter {...rest} content={parsed.content} />
      </Suspense>
    );
  }

  const LazyDownload = view.download ? lazy(view.download) : null;

  const diffText = view.diffText
    ? (raw: string) => {
        const parsed = parseEditableContent(view.spec, raw);
        return parsed.ok && view.diffText ? view.diffText(parsed.content) : null;
      }
    : null;

  return {
    kind: view.spec.kind,
    preload: () => void view.editor().catch(() => undefined),
    Editor,
    exporters,
    Presenter: LazyPresenter ? Presenter : null,
    Download: LazyDownload,
    watched: view.watched ?? false,
    diffText,
  };
}
