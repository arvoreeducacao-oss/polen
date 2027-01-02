import "./lib/legacy-storage.ts";
import "@fontsource-variable/figtree";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/jetbrains-mono";
import "./styles/polen.css";
import "./phone/phone-screens.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { ApiError } from "./lib/api.ts";
import { bootStaleMs, startBootQueries } from "./lib/boot-queries.ts";
import { refreshChatsOnReturn } from "./lib/chats-on-return.ts";
import { failedAheadOfTime, warmingPages } from "./lib/lazy-page.tsx";
import { browserReloadPlace, reloadOnceForNewBuild } from "./lib/stale-build.ts";
import { installSelectAllGuard } from "./lib/select-all.ts";
import { router } from "./app.tsx";

function detectShell(): string | null {
  const fromQuery = new URLSearchParams(window.location.search).get("shell");
  try {
    if (fromQuery) sessionStorage.setItem("polen-shell", fromQuery);
    return fromQuery ?? sessionStorage.getItem("polen-shell");
  } catch {
    return fromQuery;
  }
}

const shell = detectShell();
if (shell === "desktop-mac" || shell === "desktop") document.documentElement.dataset.shell = shell;

installSelectAllGuard(window);

function retryable(error: ApiError): boolean {
  if (error.status >= 400 && error.status < 500) return false;
  return !(error.status === 0 && !navigator.onLine);
}

const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) => count < 2 && !(error instanceof ApiError && !retryable(error)),
      refetchOnWindowFocus: false,
      staleTime: bootStaleMs,
      networkMode: "offlineFirst",
    },
  },
});

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

window.addEventListener("vite:preloadError", (event) => {
  if (!warmingPages()) {
    if (reloadOnceForNewBuild(browserReloadPlace())) event.preventDefault();
    return;
  }
  window.setTimeout(() => {
    if (!failedAheadOfTime(event.payload)) reloadOnceForNewBuild(browserReloadPlace());
  });
});

startBootQueries(client, window.location.pathname);
refreshChatsOnReturn(client);

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
