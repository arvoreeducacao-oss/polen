import { z } from "zod";

export const sharedContentEvent = "polen-shared-content";
export const sharedContentReady = "polen-share-ready";

export type SharedContent = { text: string; files: File[] };

const SharedPart = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string() }),
  z.object({ kind: z.literal("file"), name: z.string().min(1), mime: z.string() }),
  z.object({ kind: z.literal("chunk"), base64: z.base64() }),
  z.object({ kind: z.literal("end") }),
]);

type OpenFile = { name: string; mime: string; chunks: Uint8Array<ArrayBuffer>[] };

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
}

export function sharedParts(done: (content: SharedContent) => void): (part: unknown) => void {
  const texts: string[] = [];
  const files: OpenFile[] = [];
  return (received) => {
    const read = SharedPart.safeParse(received);
    if (!read.success) return;
    const part = read.data;
    switch (part.kind) {
      case "text":
        texts.push(part.text);
        return;
      case "file":
        files.push({ name: part.name, mime: part.mime, chunks: [] });
        return;
      case "chunk":
        files.at(-1)?.chunks.push(Uint8Array.from(atob(part.base64), (letter) => letter.charCodeAt(0)));
        return;
      case "end":
        done({
          text: texts.join("\n\n").trim(),
          files: files.map(({ name, mime, chunks }) => new File(chunks, name, { type: mime })),
        });
    }
  };
}

export function receiveSharedContent(done: (content: SharedContent) => void): () => void {
  const receive = sharedParts((content) => {
    stop();
    done(content);
  });
  const listen = (event: Event) => {
    if (event instanceof CustomEvent) receive(event.detail);
  };
  const stop = () => window.removeEventListener(sharedContentEvent, listen);
  window.addEventListener(sharedContentEvent, listen);
  window.ReactNativeWebView?.postMessage(JSON.stringify({ type: sharedContentReady }));
  return stop;
}
