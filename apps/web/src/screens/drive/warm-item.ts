import type { QueryClient } from "@tanstack/react-query";
import { matchPath } from "react-router";
import { driveItemQuery, driveListQuery } from "./api.ts";
import { knownItem } from "./known-item.ts";

export const loadItemScreen = () => import("./item-screen.tsx");

const hoverMs = 70;

export type WarmTarget = { place: "item" | "folder"; id: string };

export function warmTargetOf(href: string, origin: string): WarmTarget | null {
  if (!URL.canParse(href, origin)) return null;
  const url = new URL(href, origin);
  if (url.origin !== origin) return null;
  const item = matchPath("/drive/i/:id", url.pathname)?.params.id;
  if (item) return { place: "item", id: item };
  const folder = matchPath("/drive/f/:id", url.pathname)?.params.id;
  return folder ? { place: "folder", id: folder } : null;
}

const quietly = (work: Promise<unknown>) => void work.catch(() => undefined);

const withoutVersions: ReadonlySet<string> = new Set(["folder", "screens"]);

export function warmDriveItem(client: QueryClient, itemId: string, withLinked = true): void {
  const known = knownItem(client, itemId);
  const listed = known && !withoutVersions.has(known.kind) ? (known.currentVersion ?? 0) : 0;
  quietly(loadItemScreen());
  const item = client.fetchQuery(driveItemQuery(itemId));
  quietly(item);
  quietly(
    import("./warm-version.ts").then(async ({ warmVersion }) => {
      if (listed > 0) quietly(warmVersion(client, itemId, listed, withLinked));
      const { kind, currentVersion } = await item;
      if (withoutVersions.has(kind) || currentVersion === 0 || currentVersion === listed) return;
      await warmVersion(client, itemId, currentVersion, withLinked);
    }),
  );
}

function warm(client: QueryClient, target: WarmTarget): void {
  if (target.place === "item") {
    warmDriveItem(client, target.id);
    return;
  }
  quietly(client.fetchQuery(driveItemQuery(target.id)));
  quietly(client.fetchQuery(driveListQuery(target.id)));
}

function targetUnder(event: Event): WarmTarget | null {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  return link instanceof HTMLAnchorElement ? warmTargetOf(link.href, window.location.origin) : null;
}

export function warmDriveLinks(client: QueryClient, root: Document): () => void {
  let waiting: ReturnType<typeof setTimeout> | null = null;
  const forget = () => {
    if (waiting) clearTimeout(waiting);
    waiting = null;
  };
  const near = (event: Event) => {
    forget();
    const target = targetUnder(event);
    if (target) waiting = setTimeout(() => warm(client, target), hoverMs);
  };
  const pressed = (event: Event) => {
    forget();
    const target = targetUnder(event);
    if (target) warm(client, target);
  };
  root.addEventListener("pointerover", near, { passive: true });
  root.addEventListener("focusin", near);
  root.addEventListener("pointerdown", pressed, { passive: true });
  return () => {
    forget();
    root.removeEventListener("pointerover", near);
    root.removeEventListener("focusin", near);
    root.removeEventListener("pointerdown", pressed);
  };
}
