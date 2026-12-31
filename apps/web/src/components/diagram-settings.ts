import type { MermaidConfig } from "mermaid";

export const diagramSecureKeys = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "suppressErrorRendering",
  "maxEdges",
  "dompurifyConfig",
  "themeCSS",
];

export const diagramLabelTagsRemoved = [
  "a",
  "audio",
  "feImage",
  "image",
  "img",
  "input",
  "picture",
  "source",
  "style",
  "use",
  "video",
];

export const diagramLabelAttributesRemoved = ["style", "background", "poster", "srcset"];

export function diagramSettings(dark: boolean): MermaidConfig {
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: dark ? "dark" : "neutral",
    fontFamily: "system-ui, sans-serif",
    secure: diagramSecureKeys,
    dompurifyConfig: { FORBID_TAGS: diagramLabelTagsRemoved, FORBID_ATTR: diagramLabelAttributesRemoved },
  };
}
