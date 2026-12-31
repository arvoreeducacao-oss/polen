import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { connectorIcons } from "./connector-icons.ts";
import { catalogIdForUrl, ConnectorLogo, connectorIconSrc, connectorLogoSource } from "./connector-logo.tsx";

const northwind = "https://mcp.northwind.example/mcp";
const northwindIcon = `/api/connectors/icon?url=${encodeURIComponent(northwind)}`;

describe("where a connector's logo comes from", () => {
  it("uses Pólen's own logo by catalog id first", () => {
    expect(connectorLogoSource({ name: "Northwind Drive", catalogId: "google-drive", url: northwind })).toEqual({
      kind: "glyph",
      path: connectorIcons["google-drive"],
    });
    const html = renderToStaticMarkup(<ConnectorLogo name="Northwind Mail" catalogId="gmail" url={northwind} />);
    expect(html).toContain(connectorIcons.gmail);
    expect(html).not.toContain("<img");
  });

  it("finds the catalog entry by the server address when there is no catalog id", () => {
    expect(catalogIdForUrl("https://calendarmcp.googleapis.com/mcp/v1/")).toBe("google-calendar");
    expect(catalogIdForUrl("https://mcp.linear.app/mcp?team=northwind")).toBe("linear");
    expect(catalogIdForUrl("https://mcp.linear.app/other")).toBeNull();
    expect(connectorLogoSource({ name: "Tickets", url: "https://mcp.linear.app/mcp" })).toEqual({
      kind: "glyph",
      path: connectorIcons.linear,
    });
  });

  it("falls back to the catalog name, then to the icon the engine finds for the server", () => {
    expect(connectorLogoSource({ name: "Hugging Face" })).toEqual({ kind: "glyph", path: connectorIcons.huggingface });
    expect(connectorLogoSource({ name: "Northwind CRM", url: `${northwind}?token=hidden#top` })).toEqual({
      kind: "image",
      src: northwindIcon,
    });
    const html = renderToStaticMarkup(<ConnectorLogo name="Northwind CRM" url={northwind} />);
    expect(html).toContain(`src="${northwindIcon}"`);
    expect(html).toContain('class="mono-logo connector-image"');
  });

  it("shows the monogram when there is no address or the icon failed", () => {
    expect(connectorLogoSource({ name: "northwind crm" })).toEqual({ kind: "monogram", letter: "N" });
    expect(connectorLogoSource({ name: "Northwind CRM", url: northwind }, new Set([northwindIcon]))).toEqual({
      kind: "monogram",
      letter: "N",
    });
    expect(connectorIconSrc("ftp://files.northwind.example")).toBeNull();
    const html = renderToStaticMarkup(<ConnectorLogo name="Northwind CRM" />);
    expect(html).toBe('<span class="mono-logo" aria-hidden="true">N</span>');
  });

  it("marks a command on this computer instead of looking for an icon", () => {
    expect(connectorLogoSource({ name: "Northwind files", local: true })).toEqual({ kind: "local" });
    expect(connectorLogoSource({ name: "Git", local: true })).toEqual({ kind: "glyph", path: connectorIcons.git });
  });
});
