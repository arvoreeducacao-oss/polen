import { useEffect, useState } from "react";
import type * as Shiki from "shiki";
import type { ArtifactKind } from "@polen/shared";

let highlighter: Promise<typeof Shiki> | null = null;

export function highlightLanguage(kind: ArtifactKind, language: string | null): string {
  switch (kind) {
    case "markdown":
      return "markdown";
    case "html":
      return "html";
    case "react":
      return language === "tsx" ? "tsx" : "jsx";
    case "svg":
      return "xml";
    case "mermaid":
      return "mermaid";
    default:
      return language ?? "text";
  }
}

export function CodeView({ code, lang, dark }: { code: string; lang: string; dark: boolean }) {
  const [html, setHtml] = useState<{ source: string; markup: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    highlighter ??= import("shiki");
    void highlighter
      .then((shiki) => {
        const language = (shiki.bundledLanguages as Record<string, unknown>)[lang] ? lang : "text";
        return shiki.codeToHtml(code, { lang: language, theme: dark ? "github-dark-default" : "github-light-default" });
      })
      .then((markup) => {
        if (!cancelled) setHtml({ source: code, markup });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [code, lang, dark]);

  if (html && html.source === code) {
    return <div className="artifact-code" dangerouslySetInnerHTML={{ __html: html.markup }} />;
  }
  return (
    <div className="artifact-code">
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}
