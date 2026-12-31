import { useEffect, useState } from "react";

type Render = (tex: string, display: boolean) => string;

let rendererPromise: Promise<Render> | null = null;

function loadRenderer(): Promise<Render> {
  rendererPromise ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([katex]) =>
      (tex, display) =>
        katex.default.renderToString(tex, {
          displayMode: display,
          throwOnError: true,
          strict: "ignore",
          output: "htmlAndMathml",
        }),
  );
  return rendererPromise;
}

export function MathView({ tex, display }: { tex: string; display: boolean }) {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadRenderer()
      .then((render) => {
        if (cancelled) return;
        try {
          setHtml(render(tex, display));
        } catch {
          setHtml(null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [tex, display]);

  if (html === null) {
    return display ? (
      <pre className="math-source">
        <code>{tex}</code>
      </pre>
    ) : (
      <code className="math-source">{tex}</code>
    );
  }
  return display ? (
    <div className="math-display" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <span className="math-inline" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
