import { z } from "zod";

const reloadKey = "polen-stale-build-reload";
const retryWindowMs = 60_000;
const maxDetailChars = 2000;

const chunkFailure =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Failed to load module script|Unable to preload CSS|ChunkLoadError|Loading (?:CSS )?chunk [\w-]+ failed/i;

const ReloadMark = z.object({ url: z.string(), at: z.number() });

export type ReloadPlace = {
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  href: string;
  now: number;
  reload: (url: string) => void;
};

export function isStaleBuildError(error: unknown): boolean {
  if (error instanceof Error) return error.name === "ChunkLoadError" || chunkFailure.test(error.message);
  return typeof error === "string" && chunkFailure.test(error);
}

function readMark(storage: ReloadPlace["storage"]): z.infer<typeof ReloadMark> | null {
  try {
    const raw = storage?.getItem(reloadKey);
    const parsed = raw ? ReloadMark.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function reloadOnceForNewBuild(place: ReloadPlace): boolean {
  if (!place.storage) return false;
  const mark = readMark(place.storage);
  if (mark && mark.url === place.href && place.now - mark.at < retryWindowMs) return false;
  try {
    place.storage.setItem(reloadKey, JSON.stringify({ url: place.href, at: place.now }));
  } catch {
    return false;
  }
  place.reload(place.href);
  return true;
}

function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function browserReloadPlace(href: string = window.location.href): ReloadPlace {
  return {
    storage: sessionStorageOrNull(),
    href,
    now: Date.now(),
    reload: (url) => {
      if (url === window.location.href) window.location.reload();
      else window.location.assign(url);
    },
  };
}

export function errorDetail(error: unknown): string {
  const text =
    error instanceof Error
      ? [`${error.name}: ${error.message}`, error.stack?.split("\n").slice(1, 8).join("\n") ?? ""]
          .filter(Boolean)
          .join("\n")
      : typeof error === "object" && error !== null && "status" in error
        ? `${String((error as { status: unknown }).status)} ${String((error as { statusText?: unknown }).statusText ?? "")}`.trim()
        : String(error);
  return text.slice(0, maxDetailChars);
}
