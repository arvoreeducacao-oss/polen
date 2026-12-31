import {
  builtInFontsBesides,
  type CompanyFont,
  type HtmlDeck,
  htmlDeckFileIds,
  type HtmlDeckFont,
  htmlDeckFontsUsed,
  type HtmlDeckFrameClock,
  type HtmlDeckFrameCommand,
  type HtmlDeckFrameDrawing,
  HtmlDeckFrameEvent,
  type HtmlDeckFrameFont,
  type HtmlDeckFrameMode,
  type HtmlDeckFrameSize,
  type HtmlDeckFrameTransition,
  htmlDeckText,
  polenFrameMessage,
} from "@polen/shared";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { fetchImage } from "../slides/images.ts";
import { useEditableImageSource } from "../work/editable/images.tsx";
import { companyFonts, companyFontsUsed, loadDeckFonts } from "./deck-fonts.ts";

const build = import.meta.env.VITE_POLEN_BUILD;
export const deckFrameUrl = `/api/deck-frame${build ? `?build=${build}` : ""}`;

export type DeckFrameView = {
  index: number;
  step: number;
  play: boolean;
  mode: HtmlDeckFrameMode;
  editable: boolean;
  badges: boolean;
  transition: HtmlDeckFrameTransition | null;
  layers?: boolean;
  under?: readonly number[];
  clock?: HtmlDeckFrameClock;
  strip?: readonly number[];
};

export type DeckFrameHandle = {
  edit: (path: string) => void;
  pick: (path: string) => void;
  link: (path: string, target: string | null) => void;
  clear: () => void;
  replay: () => void;
  probe: (x: number, y: number) => void;
};

export type DeckFrameAssets = { images: Record<string, Blob>; fonts: HtmlDeckFrameFont[] };

export const emptyDeckFrameAssets: DeckFrameAssets = { images: {}, fonts: [] };

export function deckRenderCommand(
  deck: HtmlDeck,
  assets: DeckFrameAssets,
  size?: HtmlDeckFrameSize,
  heights?: readonly number[],
  drawing?: HtmlDeckFrameDrawing | null,
): HtmlDeckFrameCommand {
  return {
    type: "polen:deck:render",
    css: deck.css,
    slides: deck.slides.map((slide, at) => {
      const height = heights?.[at];
      return height ? { html: slide.html, height } : { html: slide.html };
    }),
    images: assets.images,
    fonts: assets.fonts,
    ...(size ? { size } : {}),
    ...(drawing ? { drawing } : {}),
  };
}

export function deckShowCommand(view: DeckFrameView): HtmlDeckFrameCommand {
  return { type: "polen:deck:show", ...view };
}

const imageCache = new Map<string, Promise<Blob | null>>();

function cachedImage(url: string): Promise<Blob | null> {
  let pending = imageCache.get(url);
  if (!pending) {
    pending = fetchImage(url);
    imageCache.set(url, pending);
    void pending.then((blob) => {
      if (!blob) imageCache.delete(url);
    });
  }
  return pending;
}

type AssetRequest = { images: { id: string; url: string }[]; fonts: HtmlDeckFont[]; company: CompanyFont[] };

const noAssets = JSON.stringify({ images: [], fonts: [], company: [] } satisfies AssetRequest);

function useCompanyFonts(): readonly CompanyFont[] | null {
  const [fonts, setFonts] = useState<readonly CompanyFont[] | null>(null);
  useEffect(() => {
    let active = true;
    void companyFonts().then((list) => {
      if (active) setFonts(list);
    });
    return () => {
      active = false;
    };
  }, []);
  return fonts;
}

export const deckAssetsWaitMs = 4_000;

export function useDeckAssetsState(deck: HtmlDeck): { assets: DeckFrameAssets; ready: boolean } {
  const company = useCompanyFonts();
  const source = useEditableImageSource();
  const key = useMemo(() => {
    const companyUsed = company && company.length > 0 ? companyFontsUsed(htmlDeckText(deck), company) : [];
    return JSON.stringify({
      images: htmlDeckFileIds(deck)
        .sort()
        .map((id) => ({ id, url: source(id) })),
      fonts: builtInFontsBesides(htmlDeckFontsUsed(deck), companyUsed),
      company: companyUsed,
    } satisfies AssetRequest);
  }, [deck, company, source]);
  const [assets, setAssets] = useState<{ key: string; value: DeckFrameAssets }>({
    key: noAssets,
    value: emptyDeckFrameAssets,
  });
  useEffect(() => {
    if (key === noAssets) return;
    let active = true;
    const { images: wanted, fonts, company: companyUsed } = JSON.parse(key) as AssetRequest;
    void Promise.all([Promise.all(wanted.map(({ url }) => cachedImage(url))), loadDeckFonts(fonts, companyUsed)]).then(
      ([blobs, loaded]) => {
        if (!active) return;
        const images: Record<string, Blob> = {};
        blobs.forEach((blob, at) => {
          const id = wanted[at]?.id;
          if (blob && id) images[id] = blob;
        });
        setAssets({ key, value: { images, fonts: loaded } });
      },
    );
    return () => {
      active = false;
    };
  }, [key]);
  const [waitedFor, setWaitedFor] = useState<string | null>(null);
  const complete = company !== null && (key === noAssets || assets.key === key);
  useEffect(() => {
    if (complete) return;
    const timer = setTimeout(() => setWaitedFor(key), deckAssetsWaitMs);
    return () => clearTimeout(timer);
  }, [complete, key]);
  return { assets: key === noAssets ? emptyDeckFrameAssets : assets.value, ready: complete || waitedFor === key };
}

export function useDeckAssets(deck: HtmlDeck): DeckFrameAssets {
  return useDeckAssetsState(deck).assets;
}

export function deckAssetsFor(deck: HtmlDeck, assets: DeckFrameAssets): DeckFrameAssets {
  const images: Record<string, Blob> = {};
  for (const id of htmlDeckFileIds(deck)) {
    const image = assets.images[id];
    if (image) images[id] = image;
  }
  return { images, fonts: assets.fonts };
}

export function sameDeckAssets(a: DeckFrameAssets, b: DeckFrameAssets): boolean {
  const ids = Object.keys(a.images);
  return (
    ids.length === Object.keys(b.images).length &&
    ids.every((id) => a.images[id] === b.images[id]) &&
    a.fonts.length === b.fonts.length &&
    a.fonts.every((font, at) => {
      const other = b.fonts[at];
      return (
        font === other ||
        (font.family === other?.family &&
          font.weight === other.weight &&
          font.style === other.style &&
          font.data === other.data)
      );
    })
  );
}

export function useDeckAssetsFor(deck: HtmlDeck, assets: DeckFrameAssets): DeckFrameAssets {
  const own = useMemo(() => deckAssetsFor(deck, assets), [deck, assets]);
  const [kept, setKept] = useState(own);
  if (kept !== own && !sameDeckAssets(kept, own)) {
    setKept(own);
    return own;
  }
  return kept;
}

export function DeckFrame({
  deck,
  view,
  assets,
  title,
  className,
  onEvent,
  handle,
  thumbnail = false,
  size,
  heights,
  drawing = null,
}: {
  deck: HtmlDeck;
  view: DeckFrameView;
  assets: DeckFrameAssets;
  title: string;
  className?: string;
  onEvent?: (event: HtmlDeckFrameEvent) => void;
  handle?: Ref<DeckFrameHandle>;
  thumbnail?: boolean;
  size?: HtmlDeckFrameSize;
  heights?: readonly number[];
  drawing?: HtmlDeckFrameDrawing | null;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(0);
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const parsed = HtmlDeckFrameEvent.safeParse(polenFrameMessage(event.data));
      if (!parsed.success) return;
      if (parsed.data.type === "polen:deck:ready") setReady((value) => value + 1);
      onEventRef.current?.(parsed.data);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  const post = useCallback(
    (command: HtmlDeckFrameCommand) => frame.current?.contentWindow?.postMessage(command, "*"),
    [],
  );

  const width = size?.width;
  const height = size?.height;
  useEffect(() => {
    if (ready) {
      post(deckRenderCommand(deck, assets, width && height ? { width, height } : undefined, heights, drawing));
    }
  }, [post, ready, deck, assets, width, height, heights, drawing]);

  const { index, step, play, mode, editable, badges, transition, layers, under, clock, strip } = view;
  useEffect(() => {
    if (ready) {
      post(deckShowCommand({ index, step, play, mode, editable, badges, transition, layers, under, clock, strip }));
    }
  }, [
    post,
    ready,
    deck,
    assets,
    width,
    height,
    heights,
    drawing,
    index,
    step,
    play,
    mode,
    editable,
    badges,
    transition,
    layers,
    under,
    clock,
    strip,
  ]);

  useImperativeHandle(
    handle,
    () => ({
      edit: (path) => post({ type: "polen:deck:edit", path }),
      pick: (path) => post({ type: "polen:deck:pick", path }),
      link: (path, target) => post({ type: "polen:deck:link", path, target }),
      clear: () => post({ type: "polen:deck:clear" }),
      replay: () => post({ type: "polen:deck:replay" }),
      probe: (x, y) => post({ type: "polen:deck:probe", x, y }),
    }),
    [post],
  );

  return (
    <iframe
      ref={frame}
      className={className}
      style={{ colorScheme: "light" }}
      title={title}
      src={deckFrameUrl}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      loading={thumbnail ? "lazy" : undefined}
      tabIndex={thumbnail ? -1 : undefined}
      aria-hidden={thumbnail ? true : undefined}
    />
  );
}
