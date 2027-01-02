import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawElement, NonDeletedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { Collaborator, SocketId } from "@excalidraw/excalidraw/types";
import { ChatCircleTextIcon } from "../../../components/icons.tsx";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import {
  type BoardElement,
  boardSceneSource,
  type Box,
  elementBounds,
  type StoredBoardFile,
} from "@polen/shared/board";
import { liveRoomSnapshot, writeLiveRoomChange, type LiveRoomSnapshot } from "@polen/shared/live-room";
import { prefersReducedMotion } from "../../../components/motion.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import type { DocumentRoomBinding } from "../editable/document/document-room.ts";
import { sharedImageUrl, uploadEditableImage, useEditableImageSource } from "../editable/images.tsx";
import {
  embeddedImages,
  fitsStoredImage,
  imageFileOf,
  imagesToStore,
  storedImageData,
  storedImages,
} from "./board-images.ts";
import { boardCollaborators, boardPresence, presenceBoardField, removedInRoom } from "./board-room.ts";
import { drawFrame, drawPlan, newElementIds, outOfView } from "./draw-in.ts";
import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  WelcomeScreen,
  reconcileElements,
  restoreElements,
} from "./excalidraw-runtime.ts";
import { contentSignature, safeLink, sceneFromEditor, type BoardSceneData } from "./scene-data.ts";
import "./board.css";

export type BoardEditorProps = {
  scene: BoardSceneData;
  theme: "light" | "dark";
  readOnly?: boolean;
  drawIn?: boolean;
  onChange?: (scene: BoardSceneData) => void;
  onSelectionChange?: (elementIds: string[]) => void;
  room?: DocumentRoomBinding | null;
  commentPins?: readonly BoardCommentPin[];
  outlinedPiece?: string | null;
  focusPiece?: { piece: string; request: number } | null;
  onPinOpen?: (key: string) => void;
  onPick?: (piece: string | null) => void;
  onElements?: (elements: readonly BoardElement[]) => void;
};

export type BoardCommentPin = { key: string; piece: string; initials: string | null; label: string; focused: boolean };

type BoardView = { scrollX: number; scrollY: number; zoom: number };

const pinSpacing = 24;
const clickSlop = 4;
const pickSlop = 6;

function pieceOf(element: ExcalidrawElement): string {
  return element.type === "text" && element.containerId ? element.containerId : element.id;
}

function boxOf(element: ExcalidrawElement): Box {
  return elementBounds(element as unknown as BoardElement);
}

function pieceAt(elements: readonly ExcalidrawElement[], x: number, y: number, slop: number): string | null {
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index];
    if (!element || element.isDeleted) continue;
    const box = boxOf(element);
    if (x >= box.x - slop && x <= box.x + box.width + slop && y >= box.y - slop && y <= box.y + box.height + slop) {
      return pieceOf(element);
    }
  }
  return null;
}

function sameView(view: BoardView, appState: Pick<AppState, "scrollX" | "scrollY" | "zoom">): boolean {
  return view.scrollX === appState.scrollX && view.scrollY === appState.scrollY && view.zoom === appState.zoom.value;
}

const roomBatchMs = 40;
const pointerEveryMs = 50;
const sharedImageWaitMs = 20_000;
const storeAttempts = 3;

function roomScene(snapshot: LiveRoomSnapshot | null): BoardSceneData | null {
  if (snapshot?.kind !== "board") return null;
  const content = snapshot.content as Partial<BoardSceneData>;
  if (!Array.isArray(content.elements)) return null;
  return {
    schemaVersion: 1,
    type: "excalidraw",
    version: 2,
    source: typeof content.source === "string" ? content.source : boardSceneSource,
    elements: content.elements,
    appState: content.appState ?? {},
    files: content.files ?? {},
  };
}

function roomAppState(
  appState: BoardSceneData["appState"],
  current: AppState,
): Pick<AppState, "viewBackgroundColor" | "gridSize" | "gridModeEnabled"> {
  return {
    viewBackgroundColor: appState.viewBackgroundColor ?? current.viewBackgroundColor,
    gridSize: typeof appState.gridSize === "number" ? appState.gridSize : current.gridSize,
    gridModeEnabled: appState.gridModeEnabled ?? current.gridModeEnabled,
  };
}

function restored(scene: BoardSceneData): ExcalidrawElement[] {
  return restoreElements(scene.elements, null, { repairBindings: true });
}

const minFitSize = 120;

function laidOut(appState: AppState): boolean {
  return appState.width >= minFitSize && appState.height >= minFitSize;
}

function selectedIds(appState: AppState): string {
  return Object.entries(appState.selectedElementIds)
    .filter(([, selected]) => selected)
    .map(([id]) => id)
    .sort()
    .join(",");
}

function openLink(element: NonDeletedExcalidrawElement, event: CustomEvent<unknown>): void {
  event.preventDefault();
  const link = safeLink(element.link);
  if (link) window.open(link, "_blank", "noopener,noreferrer");
}

const uiOptions = {
  canvasActions: {
    changeViewBackgroundColor: true,
    clearCanvas: true,
    export: false as const,
    loadScene: false,
    saveAsImage: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
  tools: { image: true },
};

export default function BoardEditor({
  scene,
  theme,
  readOnly = false,
  drawIn = false,
  onChange,
  onSelectionChange,
  room = null,
  commentPins = [],
  outlinedPiece = null,
  focusPiece = null,
  onPinOpen,
  onPick,
  onElements,
}: BoardEditorProps) {
  const { t, locale } = useI18n();
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const roomDoc = room?.doc ?? null;
  const roomAwareness = room?.awareness ?? null;
  const roomPersonId = room?.user.personId ?? null;
  const roomWritable = room?.canWrite ?? false;
  const shownRoom = useRef<LiveRoomSnapshot | null>(null);
  const roomOrigin = useRef({});
  const pointerSent = useRef(0);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const lastButton = useRef<"up" | "down">("up");
  const imageSource = useEditableImageSource();
  const currentImageSource = useRef(imageSource);
  const stored = useRef(new Map<string, StoredBoardFile>());
  const requested = useRef(new Set<string>());
  const storing = useRef(new Set<string>());
  const failedStores = useRef(new Map<string, number>());
  const [initial] = useState(() => {
    const opening = (roomDoc ? roomScene(liveRoomSnapshot(roomDoc)) : null) ?? scene;
    const openingStored = storedImages(opening.files);
    for (const file of openingStored) stored.current.set(file.id, file);
    const elements = restored(opening);
    const drawOnOpen = drawIn && !prefersReducedMotion() && elements.some((element) => !element.isDeleted);
    return {
      signature: contentSignature(elements),
      elements,
      storedFiles: openingStored,
      drawOnOpen,
      data: {
        elements: drawOnOpen ? [] : elements,
        appState: {
          viewBackgroundColor: opening.appState.viewBackgroundColor ?? "#ffffff",
          ...(opening.appState.gridModeEnabled !== undefined
            ? { gridModeEnabled: opening.appState.gridModeEnabled }
            : {}),
        },
        files: Object.fromEntries(embeddedImages(opening.files).map((file) => [file.id, file])),
        scrollToContent: true,
      },
    };
  });
  const emitted = useRef(initial.signature);
  const selection = useRef("");
  const fitted = useRef(false);
  const latest = useRef({ onChange, onSelectionChange, readOnly, drawIn, roomDoc, roomWritable });
  const shown = useRef<readonly ExcalidrawElement[]>(initial.elements);
  const animation = useRef<number | null>(null);
  const animating = useRef(false);
  const openedDrawn = useRef(false);
  const [view, setView] = useState<BoardView>({ scrollX: 0, scrollY: 0, zoom: 1 });
  const [, setLayout] = useState("");
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const reportedElements = useRef<string | null>(null);
  const viewMode = readOnly || (roomDoc !== null && !roomWritable);
  const focusTarget = focusPiece?.piece ?? null;
  const focusRequest = focusPiece?.request ?? 0;

  const keepView = (appState: Pick<AppState, "scrollX" | "scrollY" | "zoom">) =>
    setView((current) =>
      sameView(current, appState)
        ? current
        : { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom.value },
    );

  useEffect(() => {
    latest.current = { onChange, onSelectionChange, readOnly, drawIn, roomDoc, roomWritable };
  }, [onChange, onSelectionChange, readOnly, drawIn, roomDoc, roomWritable]);

  useEffect(() => {
    currentImageSource.current = imageSource;
  }, [imageSource]);

  const loadStored = useCallback(
    (files: readonly StoredBoardFile[]) => {
      for (const file of files) {
        stored.current.set(file.id, file);
        if (requested.current.has(file.id)) continue;
        requested.current.add(file.id);
        void sharedImageUrl(file.fileId, () => currentImageSource.current, roomDoc ? sharedImageWaitMs : 0)
          .then((url) => storedImageData(file, url))
          .then((data) => {
            if (data && api.current) api.current.addFiles([data]);
            else requested.current.delete(file.id);
          })
          .catch(() => requested.current.delete(file.id));
      }
    },
    [roomDoc],
  );

  const applyRoom = useCallback(() => {
    const editor = api.current;
    if (!editor || !roomDoc) return;
    const snapshot = liveRoomSnapshot(roomDoc);
    const next = roomScene(snapshot);
    if (!snapshot || !next) return;
    const remote = restored(next);
    const before = roomScene(shownRoom.current);
    const gone = before ? removedInRoom(before.elements, remote) : new Set<string>();
    const local = editor.getSceneElementsIncludingDeleted().filter((element) => !gone.has(element.id));
    const merged = reconcileElements(
      local,
      remote as unknown as readonly RemoteExcalidrawElement[],
      editor.getAppState(),
    );
    shownRoom.current = snapshot;
    shown.current = merged;
    emitted.current = contentSignature(merged);
    editor.addFiles(embeddedImages(next.files));
    loadStored(storedImages(next.files));
    editor.updateScene({
      elements: merged,
      appState: roomAppState(next.appState, editor.getAppState()),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, [roomDoc, loadStored]);

  useEffect(() => {
    if (!roomDoc) {
      shownRoom.current = null;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === roomOrigin.current || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        applyRoom();
      }, roomBatchMs);
    };
    roomDoc.on("update", onUpdate);
    applyRoom();
    return () => {
      roomDoc.off("update", onUpdate);
      if (timer) clearTimeout(timer);
    };
  }, [roomDoc, applyRoom]);

  useEffect(() => {
    if (!roomAwareness || !roomPersonId) return;
    const show = () => {
      const collaborators = boardCollaborators(roomAwareness.getStates(), {
        clientId: roomAwareness.clientID,
        personId: roomPersonId,
      });
      api.current?.updateScene({
        collaborators: collaborators as unknown as Map<SocketId, Collaborator>,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    };
    roomAwareness.on("change", show);
    show();
    return () => {
      roomAwareness.off("change", show);
      roomAwareness.setLocalStateField(presenceBoardField, null);
    };
  }, [roomAwareness, roomPersonId]);

  const sendPresence = (moved: { x: number; y: number } | null, button: "up" | "down") => {
    if (!roomAwareness) return;
    const now = performance.now();
    const buttonChanged = button !== lastButton.current;
    if (moved) lastPointer.current = moved;
    lastButton.current = button;
    if (moved && !buttonChanged && now - pointerSent.current < pointerEveryMs) return;
    pointerSent.current = now;
    const selected = selection.current ? selection.current.split(",") : [];
    roomAwareness.setLocalStateField(presenceBoardField, boardPresence(lastPointer.current, button, selected));
  };

  const stopDrawing = useCallback(() => {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    animating.current = false;
  }, []);

  const draw = useCallback(
    (editor: ExcalidrawImperativeAPI, final: ExcalidrawElement[], ids: ReadonlySet<string>) => {
      stopDrawing();
      const plan = drawPlan(final, ids);
      if (plan.size === 0 || prefersReducedMotion()) {
        editor.updateScene({ elements: final, captureUpdate: CaptureUpdateAction.NEVER });
        return;
      }
      const appState = editor.getAppState();
      const live = final.filter((element) => !element.isDeleted);
      const viewport = {
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
        zoom: appState.zoom.value,
        width: appState.width,
        height: appState.height,
      };
      if (
        outOfView(
          viewport,
          live.filter((element) => ids.has(element.id)),
        )
      ) {
        editor.scrollToContent(live, { fitToContent: true, animate: true, duration: 360 });
      }
      animating.current = true;
      const started = performance.now();
      const tick = (now: number) => {
        const frame = drawFrame(final, plan, now - started);
        editor.updateScene({ elements: frame.elements, captureUpdate: CaptureUpdateAction.NEVER });
        if (frame.done) {
          animation.current = null;
          animating.current = false;
          return;
        }
        animation.current = requestAnimationFrame(tick);
      };
      animation.current = requestAnimationFrame(tick);
    },
    [stopDrawing],
  );

  useEffect(() => () => stopDrawing(), [stopDrawing]);

  useEffect(() => {
    const editor = api.current;
    if (!editor || focusTarget === null) return;
    const element = editor.getSceneElements().find((candidate) => candidate.id === focusTarget);
    if (element) editor.scrollToContent(element, { animate: !prefersReducedMotion(), duration: 300 });
  }, [focusTarget, focusRequest]);

  useEffect(() => {
    const editor = api.current;
    if (!editor || roomDoc) return;
    const elements = restored(scene);
    const signature = contentSignature(elements);
    if (signature === emitted.current) return;
    emitted.current = signature;
    const added = newElementIds(shown.current, elements);
    shown.current = elements;
    editor.addFiles(embeddedImages(scene.files));
    loadStored(storedImages(scene.files));
    if (latest.current.drawIn && added.size > 0) draw(editor, elements, added);
    else {
      stopDrawing();
      editor.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    }
  }, [draw, scene, stopDrawing, roomDoc, loadStored]);

  const openDrawn = (editor: ExcalidrawImperativeAPI) => {
    if (!initial.drawOnOpen || openedDrawn.current) return;
    openedDrawn.current = true;
    fitted.current = true;
    const live = initial.elements.filter((element) => !element.isDeleted);
    requestAnimationFrame(() => {
      editor.scrollToContent(live, { fitToContent: true, animate: false });
      draw(editor, initial.elements, new Set(live.map((element) => element.id)));
    });
  };

  const emitCurrent = () => {
    const editor = api.current;
    if (!editor) return;
    emitted.current = "";
    handleChange(editor.getSceneElementsIncludingDeleted(), editor.getAppState(), editor.getFiles());
  };

  const storeNewPictures = (next: BoardSceneData, files: BinaryFiles) => {
    const used = new Set(Object.keys(next.files));
    for (const file of imagesToStore(used, files, stored.current)) {
      const failures = failedStores.current.get(file.id) ?? 0;
      if (storing.current.has(file.id) || failures >= storeAttempts || !fitsStoredImage(file)) continue;
      storing.current.add(file.id);
      void Promise.resolve(file)
        .then(imageFileOf)
        .then(uploadEditableImage)
        .then(({ fileId }) => {
          stored.current.set(file.id, {
            id: file.id,
            mimeType: file.mimeType as StoredBoardFile["mimeType"],
            fileId,
            created: file.created,
          });
          requested.current.add(file.id);
          emitCurrent();
        })
        .catch(() => failedStores.current.set(file.id, failures + 1))
        .finally(() => storing.current.delete(file.id));
    }
  };

  const handleChange = (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
    if (api.current) openDrawn(api.current);
    keepView(appState);
    if (commentPins.length > 0 || outlinedPiece !== null || onElements) {
      const placed = contentSignature(elements);
      setLayout((current) => (current === placed ? current : placed));
      if (onElements && placed !== reportedElements.current) {
        reportedElements.current = placed;
        onElements(elements.filter((element) => !element.isDeleted) as unknown as BoardElement[]);
      }
    }
    if (animating.current) return;
    if (!fitted.current && laidOut(appState) && elements.some((element) => !element.isDeleted)) {
      fitted.current = true;
      requestAnimationFrame(() => api.current?.scrollToContent(undefined, { fitToContent: true, animate: false }));
    }
    const ids = selectedIds(appState);
    if (ids !== selection.current) {
      selection.current = ids;
      latest.current.onSelectionChange?.(ids ? ids.split(",") : []);
      sendPresence(null, lastButton.current);
    }
    const { roomDoc: doc, roomWritable: writable, readOnly: locked } = latest.current;
    if (locked || (doc && !writable)) return;
    const signature = contentSignature(elements);
    if (signature === emitted.current) return;
    emitted.current = signature;
    const next = sceneFromEditor(
      elements,
      {
        viewBackgroundColor: appState.viewBackgroundColor,
        gridSize: appState.gridSize,
        gridModeEnabled: appState.gridModeEnabled,
      },
      files,
      stored.current,
    );
    storeNewPictures(next, files);
    if (doc) {
      const base = shownRoom.current ?? liveRoomSnapshot(doc);
      if (base) shownRoom.current = writeLiveRoomChange(doc, base, next, roomOrigin.current) ?? base;
      return;
    }
    latest.current.onChange?.(next);
  };

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const start = pressed.current;
    pressed.current = null;
    const editor = api.current;
    if (!onPick || !viewMode || !start || !editor) return;
    if (!(event.target instanceof HTMLCanvasElement)) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > clickSlop) return;
    const frame = event.currentTarget.getBoundingClientRect();
    const appState = editor.getAppState();
    const zoom = appState.zoom.value;
    const x = (event.clientX - frame.left) / zoom - appState.scrollX;
    const y = (event.clientY - frame.top) / zoom - appState.scrollY;
    onPick(pieceAt(editor.getSceneElements(), x, y, pickSlop / zoom));
  };

  const shownPieces = new Map<string, ExcalidrawElement>();
  if (api.current && (commentPins.length > 0 || outlinedPiece !== null)) {
    for (const element of api.current.getSceneElements()) shownPieces.set(element.id, element);
  }
  const toView = (x: number, y: number) => ({
    left: (x + view.scrollX) * view.zoom,
    top: (y + view.scrollY) * view.zoom,
  });
  const outlined = outlinedPiece ? shownPieces.get(outlinedPiece) : undefined;
  const outlineBox = outlined ? boxOf(outlined) : null;
  const stacked = new Map<string, number>();
  const placedPins = commentPins.flatMap((pin) => {
    const element = shownPieces.get(pin.piece);
    if (!element) return [];
    const box = boxOf(element);
    const order = stacked.get(pin.piece) ?? 0;
    stacked.set(pin.piece, order + 1);
    const at = toView(box.x + box.width, box.y);
    return [{ ...pin, left: at.left - order * pinSpacing, top: at.top }];
  });

  return (
    <div
      className="board-editor"
      onPointerDownCapture={(event) => {
        pressed.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUpCapture={pick}
    >
      <Excalidraw
        excalidrawAPI={(instance) => {
          api.current = instance;
          requestAnimationFrame(() => loadStored(initial.storedFiles));
          if (roomDoc) requestAnimationFrame(applyRoom);
        }}
        initialData={initial.data}
        theme={theme}
        langCode={locale === "pt-BR" ? "pt-BR" : "en"}
        viewModeEnabled={readOnly || (roomDoc !== null && !roomWritable)}
        isCollaborating={roomDoc !== null}
        onChange={handleChange}
        onScrollChange={(scrollX, scrollY, zoom) => keepView({ scrollX, scrollY, zoom })}
        onPointerUpdate={({ pointer, button }) => sendPresence({ x: pointer.x, y: pointer.y }, button)}
        onLinkOpen={openLink}
        validateEmbeddable={() => false}
        aiEnabled={false}
        UIOptions={uiOptions}
      >
        <MainMenu>
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
        <WelcomeScreen>
          <WelcomeScreen.Hints.ToolbarHint />
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Heading>
              <span className="board-empty-title">{t("board.empty.title")}</span>
              <span className="board-empty-help">{t("board.empty.help")}</span>
            </WelcomeScreen.Center.Heading>
          </WelcomeScreen.Center>
        </WelcomeScreen>
      </Excalidraw>
      {outlineBox || placedPins.length > 0 ? (
        <div className="board-comment-layer">
          {outlineBox ? (
            <span
              className="board-comment-outline"
              aria-hidden="true"
              style={{
                ...toView(outlineBox.x, outlineBox.y),
                width: outlineBox.width * view.zoom,
                height: outlineBox.height * view.zoom,
              }}
            />
          ) : null}
          {placedPins.map((pin) => (
            <button
              key={pin.key}
              type="button"
              className={`board-comment-pin${pin.focused ? " on" : ""}`}
              style={{ left: pin.left, top: pin.top }}
              aria-label={pin.label}
              title={pin.label}
              onClick={() => onPinOpen?.(pin.key)}
            >
              {pin.initials ?? <ChatCircleTextIcon size={14} weight="bold" />}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
