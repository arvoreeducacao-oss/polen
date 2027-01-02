import { TerminalIcon } from "../../../components/icons.tsx";
import { useState } from "react";
import { connectorCatalog } from "@polen/shared";
import { connectorIcons } from "./connector-icons.ts";

export type ConnectorLogoInput = {
  name: string;
  catalogId?: string | null;
  url?: string | null;
  local?: boolean;
};

export type ConnectorLogoSource =
  | { kind: "glyph"; path: string }
  | { kind: "local" }
  | { kind: "image"; src: string }
  | { kind: "monogram"; letter: string };

const failedIcons = new Set<string>();

function serverAddress(url: string | null | undefined): URL | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : null;
  } catch {
    return null;
  }
}

function samePath(left: string, right: string): boolean {
  return left.replace(/\/+$/, "") === right.replace(/\/+$/, "");
}

export function catalogIdForUrl(url: string | null | undefined): string | null {
  const address = serverAddress(url);
  if (!address) return null;
  const entry = connectorCatalog.find((item) => {
    const known = serverAddress(item.url);
    return known !== null && known.host === address.host && samePath(known.pathname, address.pathname);
  });
  return entry?.id ?? null;
}

function catalogIdForName(name: string): string | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const entry = connectorCatalog.find((item) => item.name.toLowerCase() === wanted);
  return entry?.id ?? wanted.replace(/\s+/g, "-");
}

export function connectorGlyph(input: Pick<ConnectorLogoInput, "name" | "catalogId" | "url">): string | null {
  for (const id of [input.catalogId, catalogIdForUrl(input.url), catalogIdForName(input.name)]) {
    const path = id ? connectorIcons[id] : undefined;
    if (path) return path;
  }
  return null;
}

export function connectorIconSrc(url: string | null | undefined): string | null {
  const address = serverAddress(url);
  if (!address) return null;
  return `/api/connectors/icon?${new URLSearchParams({ url: `${address.origin}${address.pathname}` }).toString()}`;
}

export function connectorLogoSource(
  input: ConnectorLogoInput,
  failed: ReadonlySet<string> = failedIcons,
): ConnectorLogoSource {
  const path = connectorGlyph(input);
  if (path) return { kind: "glyph", path };
  if (input.local) return { kind: "local" };
  const src = connectorIconSrc(input.url);
  if (src && !failed.has(src)) return { kind: "image", src };
  return { kind: "monogram", letter: input.name.trim().charAt(0).toUpperCase() || "?" };
}

export function ConnectorLogo({
  name,
  catalogId = null,
  url = null,
  local = false,
  size = 13,
}: ConnectorLogoInput & { size?: number }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const source = connectorLogoSource({ name, catalogId, url, local });
  if (source.kind === "glyph") {
    return (
      <span className="mono-logo connector-glyph" aria-hidden="true">
        <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor">
          <path d={source.path} />
        </svg>
      </span>
    );
  }
  if (source.kind === "local") {
    return (
      <span className="mono-logo connector-local" aria-hidden="true">
        <TerminalIcon size={11} weight="bold" />
      </span>
    );
  }
  if (source.kind === "image" && source.src !== failedSrc) {
    return (
      <span className="mono-logo connector-image" aria-hidden="true">
        <img
          src={source.src}
          alt=""
          width={size + 1}
          height={size + 1}
          loading="lazy"
          decoding="async"
          onError={() => {
            failedIcons.add(source.src);
            setFailedSrc(source.src);
          }}
        />
      </span>
    );
  }
  return (
    <span className="mono-logo" aria-hidden="true">
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
