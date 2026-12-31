import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "sucrase";
import { editableArtifactText, type ArtifactKind, type ArtifactPreviewTheme } from "@polen/shared";

export type PreviewMode = "preview" | "export";

export type RuntimeName = "react" | "mermaid";

type PreviewInput = {
  kind: ArtifactKind;
  title: string;
  content: string;
  language: string | null;
  theme: ArtifactPreviewTheme;
  mode: PreviewMode;
  imageDataUrl?: string | null;
  bootScript?: string | null;
};

const palette: Record<ArtifactPreviewTheme, { background: string; text: string; muted: string; error: string }> = {
  light: { background: "#fcfcfb", text: "#16191a", muted: "#5b6361", error: "#a2382a" },
  dark: { background: "#171b19", text: "#e7ece9", muted: "#a0a9a5", error: "#f09a8c" },
};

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

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function inlineScript(code: string): string {
  return code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function errorReporterScript(theme: ArtifactPreviewTheme): string {
  const colors = palette[theme];
  return `(function(){
  function show(message){
    try { parent.postMessage({ type: "polen:artifact-error", message: String(message).slice(0, 2000) }, "*"); } catch (_) {}
    var box = document.getElementById("polen-error");
    if (!box) {
      box = document.createElement("pre");
      box.id = "polen-error";
      box.setAttribute("style", "position:fixed;left:12px;right:12px;bottom:12px;margin:0;padding:12px 14px;border-radius:10px;background:${theme === "dark" ? "#3a1d19" : "#f7e6e3"};color:${colors.error};font:12.5px/1.5 ui-monospace,monospace;white-space:pre-wrap;max-height:40vh;overflow:auto;z-index:2147483647");
      (document.body || document.documentElement).appendChild(box);
    }
    box.textContent = String(message);
  }
  window.__polenShowError = show;
  window.addEventListener("error", function(event){ show(event.error && event.error.stack ? event.error.message : event.message); });
  window.addEventListener("unhandledrejection", function(event){ show(event.reason && event.reason.message ? event.reason.message : event.reason); });
})();`;
}

function baseStyle(theme: ArtifactPreviewTheme): string {
  const colors = palette[theme];
  return `:root{color-scheme:${theme}}html,body{margin:0;min-height:100%}body{background:${colors.background};color:${colors.text};font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}`;
}

function documentShell(input: {
  title: string;
  theme: ArtifactPreviewTheme;
  mode: PreviewMode;
  kind: ArtifactKind;
  style: string;
  body: string;
}): string {
  const meta =
    input.mode === "export"
      ? `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(previewSecurityPolicy(input.kind, "export"))}">`
      : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${meta}
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.title)}</title>
<style>${input.style}</style>
</head>
<body>
${input.body}
</body>
</html>`;
}

function runtimeTag(name: RuntimeName, mode: PreviewMode, version: string): string {
  if (mode === "preview")
    return `<script src="/api/artifact-runtime/${name}.js?v=${encodeURIComponent(version)}"></script>`;
  return `<script>${inlineScript(runtimeSource(name))}</script>`;
}

export function compileReact(
  source: string,
  language: string | null,
): { ok: true; code: string } | { ok: false; message: string } {
  try {
    const code = transform(source, {
      transforms: language === "jsx" ? ["jsx", "imports"] : ["jsx", "typescript", "imports"],
      jsxRuntime: "automatic",
      production: true,
      filePath: language === "jsx" ? "App.jsx" : "App.tsx",
    }).code;
    return { ok: true, code };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "The component does not compile." };
  }
}

function reactBody(input: PreviewInput): string {
  const compiled = compileReact(input.content, input.language);
  const reporter = `<script>${errorReporterScript(input.theme)}</script>`;
  if (!compiled.ok) {
    return `<div id="root"></div>${reporter}<script>window.__polenShowError(${jsonForScript(compiled.message)});</script>`;
  }
  const mount = `(function(){
  var require = window.__polenRequire;
  try {
    window.__polenDefine("artifact", function(module, exports, require){
${inlineScript(compiled.code)}
    });
    var exported = require("artifact");
    var Component = exported && (exported.default || exported.App);
    if (!Component) {
      for (var key in exported) { if (typeof exported[key] === "function") { Component = exported[key]; break; } }
    }
    var root = document.getElementById("root");
    if (Component && root && root.childNodes.length === 0) {
      var React = require("react");
      require("react-dom/client").createRoot(root, {
        onUncaughtError: function(error){ window.__polenShowError(error && error.message ? error.message : error); },
        onCaughtError: function(error){ window.__polenShowError(error && error.message ? error.message : error); }
      }).render(React.createElement(Component));
    }
  } catch (error) {
    window.__polenShowError(error && error.message ? error.message : error);
  }
})();`;
  return `<div id="root"></div>${reporter}${runtimeTag("react", input.mode, runtimeVersion("react"))}<script>${mount}</script>`;
}

function mermaidBody(input: PreviewInput): string {
  const render = `(function(){
  var source = ${jsonForScript(input.content)};
  try {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: ${jsonForScript(input.theme === "dark" ? "dark" : "neutral")}, fontFamily: "system-ui, sans-serif" });
    mermaid.render("polen-diagram", source).then(function(result){
      document.getElementById("root").innerHTML = result.svg;
    }).catch(function(error){ window.__polenShowError(error && error.message ? error.message : error); });
  } catch (error) {
    window.__polenShowError(error && error.message ? error.message : error);
  }
})();`;
  return `<div id="root"></div><script>${errorReporterScript(input.theme)}</script>${runtimeTag("mermaid", input.mode, runtimeVersion("mermaid"))}<script>${render}</script>`;
}

const htmlOpenings = [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i];

export function withBootScript(html: string, script: string): string {
  const tag = `<script>${inlineScript(script)}</script>`;
  for (const opening of htmlOpenings) {
    const match = opening.exec(html);
    if (match) {
      const end = match.index + match[0].length;
      return `${html.slice(0, end)}${tag}${html.slice(end)}`;
    }
  }
  return `${tag}${html}`;
}

export function previewDocument(input: PreviewInput): string {
  const base = baseStyle(input.theme);
  const boot = input.mode === "preview" && input.bootScript ? input.bootScript : null;
  switch (input.kind) {
    case "html": {
      if (input.mode === "preview") return boot ? withBootScript(input.content, boot) : input.content;
      const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(previewSecurityPolicy("html", "export"))}">`;
      const head = /<head[^>]*>/i.exec(input.content);
      if (head) return input.content.replace(head[0], `${head[0]}\n${meta}`);
      return `${meta}\n${input.content}`;
    }
    case "react":
      return documentShell({
        ...input,
        style: `${base}#root{min-height:100vh}`,
        body: `${boot ? `<script>${inlineScript(boot)}</script>` : ""}${reactBody(input)}`,
      });
    case "mermaid":
      return documentShell({
        ...input,
        style: `${base}body{display:grid;place-items:center;min-height:100vh;padding:24px;box-sizing:border-box}#root svg{max-width:100%;height:auto}`,
        body: mermaidBody(input),
      });
    case "svg":
      return documentShell({
        ...input,
        style: `${base}body{display:grid;place-items:center;min-height:100vh;padding:24px;box-sizing:border-box}svg{max-width:100%;height:auto}`,
        body: input.content,
      });
    case "image":
      return documentShell({
        ...input,
        style: `${base}body{display:grid;place-items:center;min-height:100vh;padding:24px;box-sizing:border-box}img{max-width:100%;height:auto;border-radius:8px}`,
        body: input.imageDataUrl
          ? `<img src="${escapeHtml(input.imageDataUrl)}" alt="${escapeHtml(input.title)}">`
          : "",
      });
    case "markdown":
    case "code":
      return documentShell({
        ...input,
        style: `${base}pre{margin:0;padding:24px;font:13px/1.6 ui-monospace,monospace;white-space:pre-wrap}`,
        body: `<pre>${escapeHtml(input.content)}</pre>`,
      });
    case "document":
    case "presentation":
    case "spreadsheet":
    case "board":
    case "deck":
    case "design":
    case "video":
      return documentShell({
        ...input,
        style: `${base}pre{margin:0;padding:24px;font:14px/1.6 system-ui,sans-serif;white-space:pre-wrap}`,
        body: `<pre>${escapeHtml(editableArtifactText(input.kind, input.content) ?? "")}</pre>`,
      });
  }
}

const runtimeCache = new Map<RuntimeName, string>();
const versionCache = new Map<RuntimeName, string>();
let runtimeFolder: string | null = null;

export function useArtifactRuntimeFolder(folder: string | null): void {
  runtimeFolder = folder;
  runtimeCache.clear();
  versionCache.clear();
}

function packageDir(fromDir: string, name: string): string {
  if (runtimeFolder) return join(runtimeFolder, name);
  return dirname(createRequire(join(fromDir, "noop.js")).resolve(`${name}/package.json`));
}

export function runtimeVersion(name: RuntimeName): string {
  const cached = versionCache.get(name);
  if (cached) return cached;
  const version = createHash("sha256").update(runtimeSource(name)).digest("hex").slice(0, 16);
  versionCache.set(name, version);
  return version;
}

export function runtimeSource(name: RuntimeName): string {
  const cached = runtimeCache.get(name);
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  let source: string;
  if (name === "mermaid") {
    source = readFileSync(join(packageDir(here, "mermaid"), "dist", "mermaid.min.js"), "utf8");
  } else {
    const react = packageDir(here, "react");
    const reactDom = packageDir(here, "react-dom");
    const scheduler = packageDir(reactDom, "scheduler");
    const modules: [string, string][] = [
      ["scheduler", join(scheduler, "cjs", "scheduler.production.js")],
      ["react", join(react, "cjs", "react.production.js")],
      ["react/jsx-runtime", join(react, "cjs", "react-jsx-runtime.production.js")],
      ["react-dom", join(reactDom, "cjs", "react-dom.production.js")],
      ["react-dom/client", join(reactDom, "cjs", "react-dom-client.production.js")],
    ];
    const definitions = modules
      .map(
        ([moduleName, path]) =>
          `define(${JSON.stringify(moduleName)}, function(module, exports, require){\n${readFileSync(path, "utf8")}\n});`,
      )
      .join("\n");
    source = `(function(){
  var definitions = {};
  var cache = {};
  var process = { env: { NODE_ENV: "production" }, emit: function(){} };
  function define(name, factory){ definitions[name] = factory; }
  function require(name){
    if (name === "react/jsx-dev-runtime") name = "react/jsx-runtime";
    if (cache[name]) return cache[name].exports;
    var factory = definitions[name];
    if (!factory) throw new Error("This artifact imports \\"" + name + "\\". Artifacts can import only react and react-dom.");
    var module = { exports: {} };
    cache[name] = module;
    factory(module, module.exports, require);
    return module.exports;
  }
${definitions}
  window.__polenDefine = define;
  window.__polenRequire = require;
})();`;
  }
  runtimeCache.set(name, source);
  return source;
}
