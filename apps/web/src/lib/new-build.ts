import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useLocation, type Location } from "react-router";
import { pageHeld } from "./held-page.ts";

const refreshedForKey = "polen-refreshed-for";
export const buildCheckMs = 5 * 60_000;
export const pageBuildKey = ["page", "build"] as const;

const moduleScript = /<script\b(?=[^>]*\btype="module")[^>]*\bsrc="(\/assets\/[^"]+\.js)"/;

export function entryOf(html: string): string | null {
  return moduleScript.exec(html)?.[1] ?? null;
}

function loadedEntry(): string | null {
  return document.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute("src") ?? null;
}

export async function newerBuild(loaded: string | null = loadedEntry()): Promise<string | null> {
  if (!loaded) return null;
  const response = await fetch("/", {
    cache: "no-store",
    credentials: "same-origin",
    headers: { accept: "text/html" },
  });
  if (!response.ok) return null;
  const served = entryOf(await response.text());
  return served && served !== loaded ? served : null;
}

export function freshStart(location: Pick<Location, "pathname" | "search" | "state">): boolean {
  return location.pathname === "/" && location.search === "" && !location.state;
}

export type RefreshPlace = { storage: Pick<Storage, "getItem" | "setItem">; reload: () => void };

export function refreshFor(build: string, place: RefreshPlace): boolean {
  if (pageHeld()) return false;
  try {
    if (place.storage.getItem(refreshedForKey) === build) return false;
    place.storage.setItem(refreshedForKey, build);
  } catch {
    return false;
  }
  place.reload();
  return true;
}

function refreshPage(build: string): void {
  refreshFor(build, { storage: window.sessionStorage, reload: () => window.location.reload() });
}

export function useNewBuild(enabled: boolean): void {
  const location = useLocation();
  const atStart = freshStart(location);
  const known = useRef<string | null>(null);
  const build = useQuery({
    queryKey: pageBuildKey,
    queryFn: () => newerBuild(),
    enabled,
    refetchInterval: buildCheckMs,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const newer = build.data ?? null;

  useEffect(() => {
    if (atStart && known.current) refreshPage(known.current);
  }, [location.key, atStart]);

  useEffect(() => {
    known.current = newer;
    if (!newer || !atStart) return;
    const refreshHidden = () => {
      if (document.visibilityState === "hidden") refreshPage(newer);
    };
    refreshHidden();
    document.addEventListener("visibilitychange", refreshHidden);
    return () => document.removeEventListener("visibilitychange", refreshHidden);
  }, [newer, atStart]);
}
