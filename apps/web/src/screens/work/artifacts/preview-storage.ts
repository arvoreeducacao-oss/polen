import { useEffect, type RefObject } from "react";
import { answerStorageCall, parseStorageCall, type ParsedStorageCall, type StorageHost } from "../../apps/bridge.ts";
import { artifactSharedStorage } from "../../drive/artifact-storage.ts";
import { artifactApi } from "./api.ts";

export const sandboxedOrigin = "null";

export type PreviewMessage = Pick<MessageEvent, "source" | "origin" | "data">;

export function previewStorageCall(
  event: PreviewMessage,
  frame: MessageEventSource | null | undefined,
): ParsedStorageCall | null {
  if (!frame || event.source !== frame) return null;
  if (event.origin !== sandboxedOrigin) return null;
  return parseStorageCall(event.data);
}

export function artifactStorageHost(artifactId: string): StorageHost {
  return {
    readData: (key) => artifactApi.readData(artifactId, key),
    writeData: (key, value) => artifactApi.writeData(artifactId, key, value),
    removeData: (key) => artifactApi.removeData(artifactId, key),
    shared: artifactSharedStorage(artifactId),
  };
}

export function useFrameStorage(
  hostId: string,
  hostFor: (id: string) => StorageHost,
  frame: RefObject<HTMLIFrameElement | null>,
): void {
  useEffect(() => {
    const host = hostFor(hostId);
    const listen = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      const parsed = previewStorageCall(event, source);
      if (!parsed || !source) return;
      void answerStorageCall(host, parsed).then((result) => source.postMessage(result, "*"));
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [hostId, hostFor, frame]);
}

export function usePreviewStorage(artifactId: string, frame: RefObject<HTMLIFrameElement | null>): void {
  useFrameStorage(artifactId, artifactStorageHost, frame);
}
