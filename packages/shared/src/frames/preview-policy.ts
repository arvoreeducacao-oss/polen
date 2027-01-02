import type { ArtifactKind } from "../index.ts";

export type PreviewMode = "preview" | "export";

const scriptedKinds = new Set<ArtifactKind>(["html", "react", "mermaid"]);

export type PreviewSandboxOptions = { downloads?: boolean; popups?: boolean };

export function previewSecurityPolicy(
  kind: ArtifactKind,
  mode: PreviewMode,
  options: PreviewSandboxOptions = {},
): string {
  const scripts = scriptedKinds.has(kind)
    ? `script-src ${mode === "preview" ? "'self' " : ""}'unsafe-inline' 'unsafe-eval'`
    : "script-src 'none'";
  return [
    "default-src 'none'",
    scripts,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    ...(mode === "preview"
      ? [
          `sandbox allow-scripts allow-forms allow-modals${options.downloads ? " allow-downloads" : ""}${
            options.popups ? " allow-popups allow-popups-to-escape-sandbox" : ""
          }`,
        ]
      : []),
  ].join("; ");
}
