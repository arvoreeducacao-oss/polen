import { Suspense, lazy, type ComponentType, type ReactNode } from "react";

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
