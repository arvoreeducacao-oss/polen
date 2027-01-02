import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { inlineScript, jsonForScript, previewSecurityPolicy } from "@polen/shared/frames";
import { PreviewSigner } from "./preview-token.ts";
import { compileReact, previewDocument, runtimeSource, runtimeVersion, useArtifactRuntimeFolder } from "./preview.ts";

describe("previewSecurityPolicy", () => {
  it("keeps every preview off the network and inside a sandbox", () => {
    for (const kind of ["html", "react", "svg", "mermaid", "markdown", "code", "image"] as const) {
      const policy = previewSecurityPolicy(kind, "preview");
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("connect-src 'none'");
      expect(policy).toContain("sandbox allow-scripts allow-forms allow-modals");
      expect(policy).not.toMatch(/https?:/);
    }
  });

  it("lets a Drive preview download what it made on a click, and nothing else", () => {
    const drive = previewSecurityPolicy("html", "preview", { downloads: true });
    expect(drive).toContain("sandbox allow-scripts allow-forms allow-modals allow-downloads");
    expect(drive).not.toContain("allow-downloads-without-user-activation");
    expect(drive).toContain("connect-src 'none'");
    expect(previewSecurityPolicy("html", "preview")).not.toContain("allow-downloads");
    expect(previewSecurityPolicy("html", "export", { downloads: true })).not.toContain("sandbox");
  });

  it("lets a Drive preview open a link in a new tab that escapes the sandbox, and nothing more", () => {
    const drive = previewSecurityPolicy("html", "preview", { downloads: true, popups: true });
    expect(drive).toContain(
      "sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox",
    );
    expect(drive).not.toContain("allow-same-origin");
    expect(drive).not.toContain("allow-top-navigation");
    expect(drive).toContain("connect-src 'none'");
    expect(previewSecurityPolicy("html", "preview", { downloads: true })).not.toContain("allow-popups");
    expect(previewSecurityPolicy("html", "preview")).not.toContain("allow-popups");
    expect(previewSecurityPolicy("html", "export", { popups: true })).not.toContain("sandbox");
  });

  it("turns scripts off for kinds that do not need them", () => {
    expect(previewSecurityPolicy("svg", "preview")).toContain("script-src 'none'");
    expect(previewSecurityPolicy("react", "export")).not.toContain("'self'");
  });
});

describe("script escaping", () => {
  it("cannot close the script element", () => {
    expect(inlineScript('const tag = "</script><img src=x>";')).not.toMatch(/<\/script/i);
    expect(jsonForScript("</script>")).not.toContain("<");
  });
});

describe("previewDocument", () => {
  it("shows a compile error instead of running broken code", () => {
    expect(compileReact("export default function App( { return <p> }", "jsx").ok).toBe(false);
    const html = previewDocument({
      kind: "react",
      title: "Broken",
      content: "export default function App( {",
      language: "jsx",
      theme: "light",
      mode: "preview",
    });
    expect(html).toContain("__polenShowError(");
    expect(html).not.toContain("/api/artifact-runtime/react.js");
  });

  it("wraps SVG and keeps its markup", () => {
    const html = previewDocument({
      kind: "svg",
      title: "Logo <b>",
      content: '<svg viewBox="0 0 10 10"><circle r="4"/></svg>',
      language: null,
      theme: "dark",
      mode: "preview",
    });
    expect(html).toContain("<title>Logo &lt;b&gt;</title>");
    expect(html).toContain('<circle r="4"/>');
  });

  it("adds the policy to an exported page", () => {
    const html = previewDocument({
      kind: "html",
      title: "Page",
      content: "<!doctype html><html><head><title>x</title></head><body>hi</body></html>",
      language: null,
      theme: "light",
      mode: "export",
    });
    const policy = html.indexOf('http-equiv="Content-Security-Policy"');
    expect(policy).toBeGreaterThan(html.indexOf("<head>"));
    expect(policy).toBeLessThan(html.indexOf("<title>"));
  });

  it("escapes Mermaid source", () => {
    const html = previewDocument({
      kind: "mermaid",
      title: "Flow",
      content: "graph TD; A-->B</script>",
      language: null,
      theme: "light",
      mode: "preview",
    });
    expect(html).not.toContain("B</script>");
    expect(html).toContain("/api/artifact-runtime/mermaid.js");
  });
});

describe("PreviewSigner", () => {
  it("accepts its own signature until it expires", () => {
    let now = 1_000;
    const signer = new PreviewSigner({ now: () => now });
    const { expires, signature } = signer.sign("art_one", 2);
    expect(signer.verify("art_one", 2, expires, signature)).toBe(true);
    expect(signer.verify("art_one", 3, expires, signature)).toBe(false);
    expect(signer.verify("art_two", 2, expires, signature)).toBe(false);
    now = expires + 1;
    expect(signer.verify("art_one", 2, expires, signature)).toBe(false);
  });
});

describe("artifact runtime folder", () => {
  it("reads the runtime from the app's own folder when one is given, and from node_modules otherwise", () => {
    const folder = mkdtempSync(join(tmpdir(), "polen-runtime-"));
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    };
    write("react/package.json", JSON.stringify({ version: "9.9.9" }));
    write("react/cjs/react.production.js", "/* fake react */");
    write("react/cjs/react-jsx-runtime.production.js", "/* fake jsx */");
    write("react-dom/package.json", JSON.stringify({ version: "9.9.9" }));
    write("react-dom/cjs/react-dom.production.js", "/* fake dom */");
    write("react-dom/cjs/react-dom-client.production.js", "/* fake client */");
    write("scheduler/package.json", JSON.stringify({ version: "0.0.1" }));
    write("scheduler/cjs/scheduler.production.js", "/* fake scheduler */");
    write("mermaid/package.json", JSON.stringify({ version: "1.0.0" }));
    write("mermaid/dist/mermaid.min.js", "/* fake mermaid */");
    const bundledReact = runtimeVersion("react");
    try {
      useArtifactRuntimeFolder(folder);
      expect(runtimeVersion("react")).not.toBe(bundledReact);
      expect(runtimeVersion("react")).toMatch(/^[0-9a-f]{16}$/);
      expect(runtimeVersion("mermaid")).not.toBe(runtimeVersion("react"));
      expect(runtimeSource("react")).toContain("/* fake client */");
      expect(runtimeSource("mermaid")).toBe("/* fake mermaid */");
    } finally {
      useArtifactRuntimeFolder(null);
      rmSync(folder, { recursive: true, force: true });
    }
    expect(runtimeVersion("react")).toBe(bundledReact);
    expect(runtimeSource("react")).not.toContain("/* fake client */");
  });
});
