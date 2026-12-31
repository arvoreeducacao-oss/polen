import type { ComponentType } from "react";
import { useSearchParams } from "react-router";
import { ArtifactPanel } from "../../work/artifacts/artifact-panel.tsx";
import type { AsidePaneProps } from "../../work/chat-aside.tsx";

const artifactParams = ["artifact", "v", "changes", "versions"];

export function useOpenArtifact(): string | null {
  const [params] = useSearchParams();
  return params.get("artifact");
}

function SidePane({ children }: AsidePaneProps) {
  return (
    <div className="pa-artifact" data-el="agent-artifact">
      {children}
    </div>
  );
}

export function AgentArtifactAside({
  conversationId,
  artifactId,
  pane: Pane = SidePane,
}: {
  conversationId: string;
  artifactId: string;
  pane?: ComponentType<AsidePaneProps>;
}) {
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get("v"));
  const update = (change: (next: URLSearchParams) => void) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        change(next);
        return next;
      },
      { replace: true },
    );
  const close = () => update((next) => artifactParams.forEach((key) => next.delete(key)));
  return (
    <Pane onClose={close}>
      <ArtifactPanel
        key={artifactId}
        conversationId={conversationId}
        artifactId={artifactId}
        requestedVersion={Number.isInteger(requested) && requested > 0 ? requested : null}
        model={null}
        showChanges={params.get("changes") === "1"}
        openVersions={params.get("versions") === "1"}
        onVersionsOpened={() => update((next) => next.delete("versions"))}
        onShowChanges={(show) => update((next) => (show ? next.set("changes", "1") : next.delete("changes")))}
        onPickVersion={(version) => update((next) => next.set("v", String(version)))}
        onClose={close}
      />
    </Pane>
  );
}
