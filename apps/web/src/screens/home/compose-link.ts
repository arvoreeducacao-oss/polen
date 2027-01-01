import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { ComposerOpening, ComposerShared } from "../../components/composer.tsx";
import { api } from "../../lib/api.ts";
import { receiveSharedContent } from "./shared-content.ts";

export const composeParam = "compose";

export type ComposeAction = "type" | "dictate" | "share";

export async function composeActionFrom(
  asked: string,
  inPhoneApp: () => Promise<boolean>,
): Promise<ComposeAction | null> {
  if (asked === "type") return "type";
  if (asked !== "dictate" && asked !== "share") return null;
  return (await inPhoneApp().catch(() => false)) ? asked : "type";
}

export function withoutCompose(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(composeParam);
  return next;
}

export function keepingCompose(path: string, params: URLSearchParams): string {
  const asked = params.get(composeParam);
  return asked === null ? path : `${path}?${new URLSearchParams({ [composeParam]: asked })}`;
}

export function useComposeLink(): { opening: ComposerOpening | null; shared: ComposerShared | null } {
  const [params, setParams] = useSearchParams();
  const [opening, setOpening] = useState<ComposerOpening | null>(null);
  const [shared, setShared] = useState<ComposerShared | null>(null);
  const stopReceiving = useRef<(() => void) | null>(null);
  const asked = params.get(composeParam);
  useEffect(() => () => stopReceiving.current?.(), []);
  useEffect(() => {
    if (asked === null) return;
    setParams(withoutCompose, { replace: true });
    void composeActionFrom(asked, api.phoneApp).then((action) => {
      if (action === null) return;
      setOpening((current) => ({ id: (current?.id ?? 0) + 1, dictate: action === "dictate" }));
      if (action !== "share") return;
      stopReceiving.current?.();
      stopReceiving.current = receiveSharedContent((content) =>
        setShared((current) => ({ id: (current?.id ?? 0) + 1, ...content })),
      );
    });
  }, [asked, setParams]);
  return { opening, shared };
}
