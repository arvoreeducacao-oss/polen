import { Suspense, lazy, type ComponentType, type ReactNode } from "react";

type LoadCode = () => Promise<unknown>;
type WhenIdle = (run: () => void) => () => void;

let warming = 0;
const failedAhead = new WeakSet<object>();

export function warmingPages(): boolean {
  return warming > 0;
}

export function failedAheadOfTime(error: unknown): boolean {
  return typeof error === "object" && error !== null && failedAhead.has(error);
}

const whenBrowserIdle: WhenIdle = (run) => {
  if (typeof window.requestIdleCallback !== "function") {
    const timer = window.setTimeout(run, 300);
    return () => window.clearTimeout(timer);
  }
  const handle = window.requestIdleCallback(run, { timeout: 2000 });
  return () => window.cancelIdleCallback(handle);
};

export function warmPages(loads: LoadCode[], whenIdle: WhenIdle = whenBrowserIdle): () => void {
  let stopped = false;
  const loadInTurn = async () => {
    for (const load of loads) {
      if (stopped) return;
      warming += 1;
      try {
        await load();
      } catch (error) {
        if (typeof error === "object" && error !== null) failedAhead.add(error);
      } finally {
        warming -= 1;
      }
    }
  };
  const cancel = whenIdle(() => void loadInTurn());
  return () => {
    stopped = true;
    cancel();
  };
}

export function lazyNamed<Module extends Record<Name, ComponentType<never>>, Name extends keyof Module & string>(
  load: () => Promise<Module>,
  name: Name,
): Module[Name] {
  return lazy(async () => ({
    default: (await load())[name] as unknown as ComponentType<object>,
  })) as unknown as Module[Name];
}

export function LazyPage({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  return <Suspense fallback={fallback}>{children}</Suspense>;
}

export function BlankPage() {
  return <main className="main" aria-busy="true" />;
}

export function pageWithoutSkeleton(element: ReactNode) {
  return <LazyPage fallback={null}>{element}</LazyPage>;
}
