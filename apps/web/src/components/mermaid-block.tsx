import { CheckIcon } from "@phosphor-icons/react";
import { CodeIcon, CopyIcon, TreeStructureIcon } from "./icons.tsx";
import { useEffect, useState } from "react";
import { useI18n } from "../lib/i18n.tsx";
import {
  DiagramCanvas,
  DiagramFullscreen,
  DiagramViewer,
  DiagramZoomControls,
  useDiagramZoom,
} from "./diagram-viewer.tsx";
import { diagramSettings } from "./diagram-settings.ts";
import { boardCanDraw, diagramTitle } from "./diagram-zoom.ts";
import { OpenOnBoardButton } from "./open-on-board.tsx";
import { Loading } from "./states.tsx";
import "./mermaid-block.css";

type RenderDiagram = (code: string, dark: boolean) => Promise<string>;

let rendererPromise: Promise<RenderDiagram> | null = null;
let renderCount = 0;
let queue: Promise<unknown> = Promise.resolve();

function loadRenderer(): Promise<RenderDiagram> {
  rendererPromise ??= import("mermaid").then(({ default: mermaid }) => (code, dark) => {
    const run = queue.then(async () => {
      mermaid.initialize(diagramSettings(dark));
      renderCount += 1;
      const { svg } = await mermaid.render(`polen-chat-diagram-${renderCount}`, code);
      return svg;
    });
    queue = run.catch(() => undefined);
    return run;
  });
  return rendererPromise;
}

export async function renderMermaidSvg(code: string, dark: boolean): Promise<string> {
  const render = await loadRenderer();
  return render(code, dark);
}

function useMermaidSvg(code: string): { svg: string | null; failed: boolean } {
  const dark = document.documentElement.dataset.theme === "dark";
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void loadRenderer()
      .then((render) => render(code, dark))
      .then((result) => {
        if (!cancelled) setSvg(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [code, dark]);

  return { svg, failed };
}

function BoardButton({ code, title }: { code: string; title: string }) {
  return boardCanDraw(code) ? <OpenOnBoardButton code={code} title={title} /> : null;
}

export function MermaidBlock({ code }: { code: string }) {
  const { t } = useI18n();
  const { svg, failed } = useMermaidSvg(code);
  const zoom = useDiagramZoom(svg ?? "", "readable-width");
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [full, setFull] = useState(false);
  const title = diagramTitle(code) ?? t("chat.diagramLabel");

  const copy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const drawn = !failed && svg !== null;
  const codeVisible = showCode || !drawn;

  return (
    <div className="codeblock mermaid-block">
      <div className="bar">
        <span className="mono">mermaid</span>
        {failed ? <span className="mermaid-note">{t("chat.diagramFailed")}</span> : null}
        <span className="sp" />
        {drawn && !codeVisible && zoom.size ? (
          <>
            <DiagramZoomControls zoom={zoom} fullscreen={false} onFullscreen={() => setFull(true)} />
            <span className="diagram-sep" />
          </>
        ) : null}
        {drawn ? <BoardButton code={code} title={title} /> : null}
        {drawn ? (
          <button
            className="ib"
            style={{ width: 26, height: 26 }}
            onClick={() => setShowCode((value) => !value)}
            aria-label={showCode ? t("chat.diagramShow") : t("chat.diagramCode")}
            aria-pressed={showCode}
          >
            {showCode ? <TreeStructureIcon size={14} /> : <CodeIcon size={14} />}
          </button>
        ) : null}
        <button
          className="ib"
          style={{ width: 26, height: 26 }}
          onClick={copy}
          aria-label={copied ? t("common.copied") : t("common.copy")}
        >
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
        </button>
      </div>
      {codeVisible || svg === null ? (
        <pre>
          <code>{code}</code>
        </pre>
      ) : (
        <DiagramCanvas svg={svg} zoom={zoom} label={t("chat.diagramLabel")} />
      )}
      {full && svg !== null ? (
        <DiagramFullscreen
          svg={svg}
          label={title}
          actions={<BoardButton code={code} title={title} />}
          onClose={() => setFull(false)}
        />
      ) : null}
    </div>
  );
}

export function MermaidArtifactView({ code, title }: { code: string; title: string }) {
  const { t } = useI18n();
  const { svg, failed } = useMermaidSvg(code);
  if (failed) {
    return (
      <div className="artifact-doc">
        <p className="mermaid-note" style={{ padding: 24 }}>
          {t("chat.diagramFailed")}
        </p>
        <pre className="mermaid-artifact-code">
          <code>{code}</code>
        </pre>
      </div>
    );
  }
  if (svg === null) return <Loading label={t("work.artifact.loading")} />;
  return <DiagramViewer svg={svg} label={title} actions={<BoardButton code={code} title={title} />} />;
}
