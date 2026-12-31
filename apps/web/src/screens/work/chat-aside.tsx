import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { Message, ModelSelection } from "@polen/shared";
import type { LivePreview } from "../../lib/conversation-stream.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { ArtifactPanel } from "./artifacts/artifact-panel.tsx";
import { watchArtifacts, type ArtifactWatch } from "./fresh-artifacts.ts";
import { LiveArtifactPanel } from "./editable/live-artifact-panel.tsx";
import { notePolenChange } from "./motion/change-highlight.ts";
import { researchSignature, useResearchRuns } from "./research/research-card.tsx";
import { SourcesPanel } from "./research/sources-panel.tsx";
import { ScreensPanel, latestScreensPart, withScreens, withoutScreens } from "./screens-panel.tsx";

const noPreviews: LivePreview[] = [];

export type AsidePaneProps = { onClose: () => void; children: ReactNode };

function SidePane({ children }: AsidePaneProps) {
  return <div className="side-pane">{children}</div>;
}

function latestPreviewFor(previews: LivePreview[], artifactId: string): LivePreview | null {
  for (let index = previews.length - 1; index >= 0; index -= 1) {
    const entry = previews[index];
    if (entry && (entry.preview.artifactId === artifactId || entry.result?.artifactId === artifactId)) return entry;
  }
  return null;
}

export function WorkChatAside({
  conversationId,
  messages,
  model,
  previews = noPreviews,
  startedHere = false,
  pane: Pane = SidePane,
}: {
  conversationId: string;
  messages: Message[];
  model: ModelSelection | null;
  previews?: LivePreview[];
  startedHere?: boolean;
  pane?: ComponentType<AsidePaneProps>;
}) {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const artifactId = params.get("artifact");
  const screensId = params.get("screens");
  const requested = Number(params.get("v"));
  const watch = useRef<ArtifactWatch | null>(null);
  const startedHereOnMount = useRef(startedHere);
  const openedFor = useRef<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const writing = previews.findLast((entry) => entry.result === null) ?? null;
  const editing = writing?.preview.artifactId ?? null;

  useEffect(() => {
    if (!writing || !editing || openedFor.current === writing.toolCallId) return;
    openedFor.current = writing.toolCallId;
    if (writing.preview.baseVersion === null) return;
    const version = String(writing.preview.baseVersion);
    setParams(
      (current) => {
        if (current.get("artifact") === editing) return current;
        const next = withoutScreens(current);
        next.set("artifact", editing);
        next.set("v", version);
        next.delete("changes");
        return next;
      },
      { replace: true },
    );
  }, [editing, writing, setParams]);
  const runs = useResearchRuns(conversationId, researchSignature(messages));

  useEffect(() => {
    const { watch: next, fresh, freshScreens } = watchArtifacts(messages, watch.current, startedHereOnMount.current);
    watch.current = next;
    for (const entry of fresh) notePolenChange(entry.part.artifactId, entry.part.version);
    const newest = fresh[fresh.length - 1];
    const newestScreens = freshScreens[freshScreens.length - 1];
    if (newestScreens) {
      setParams((current) => withScreens(current, newestScreens.part), { replace: true });
      return;
    }
    if (!newest) return;
    setParams(
      (current) => {
        const next = withoutScreens(current);
        next.set("artifact", newest.part.artifactId);
        next.set("v", String(newest.part.version));
        next.delete("changes");
        return next;
      },
      { replace: true },
    );
  }, [messages, setParams]);

  const versionsOpened = useCallback(
    () =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete("versions");
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  if (writing && writing.preview.artifactId === null && dismissed !== writing.toolCallId) {
    const dismiss = () => setDismissed(writing.toolCallId);
    return (
      <Pane onClose={dismiss}>
        <LiveArtifactPanel preview={writing.preview} onClose={dismiss} />
      </Pane>
    );
  }
  if (screensId) {
    const proposal = params.get("proposal");
    const part = latestScreensPart(messages, screensId);
    const close = () => setParams((current) => withoutScreens(current), { replace: true });
    return (
      <Pane onClose={close}>
        <ScreensPanel
          key={`${screensId}:${proposal ?? ""}`}
          itemId={screensId}
          proposal={proposal}
          screen={params.get("screen")}
          title={part?.title ?? t("drive.kind.screens")}
          file={part?.file ?? null}
          onClose={close}
        />
      </Pane>
    );
  }
  if (!artifactId) {
    const latest = runs.data?.[0];
    return latest ? <SourcesPanel run={latest} /> : null;
  }
  const close = () =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("artifact");
        next.delete("v");
        next.delete("changes");
        next.delete("versions");
        return next;
      },
      { replace: true },
    );
  return (
    <Pane onClose={close}>
      <ArtifactPanel
        key={artifactId}
        conversationId={conversationId}
        artifactId={artifactId}
        requestedVersion={Number.isInteger(requested) && requested > 0 ? requested : null}
        model={model}
        busy={messages.some((message) => message.status === "streaming")}
        showChanges={params.get("changes") === "1"}
        openVersions={params.get("versions") === "1"}
        onVersionsOpened={versionsOpened}
        onShowChanges={(show) =>
          setParams(
            (current) => {
              const next = new URLSearchParams(current);
              if (show) next.set("changes", "1");
              else next.delete("changes");
              return next;
            },
            { replace: true },
          )
        }
        live={latestPreviewFor(previews, artifactId)}
        onPickVersion={(version) =>
          setParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.set("v", String(version));
              return next;
            },
            { replace: true },
          )
        }
        onClose={close}
      />
    </Pane>
  );
}
