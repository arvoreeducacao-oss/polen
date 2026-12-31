import { useCallback, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { filePreview, type ItemParts } from "../../screens/drive/item-screen.tsx";
import { EditorLeadContext } from "../../screens/work/editable/editor-lead.ts";
import { useDriveActions } from "../drive/drive-actions.tsx";
import { PhoneRoom } from "../room.tsx";
import { ShareSheet } from "../share/share-sheet.tsx";
import { PhoneStage } from "../slides/presenter-view.tsx";
import { useSlideCount } from "../slides/slide-room.ts";
import { SlidesPlace } from "../slides/slides-place.tsx";
import { PhoneListError } from "../states.tsx";
import { useWriting } from "../writing.ts";
import { useAskAbout } from "./ask-item.ts";
import { CommentsSheet } from "./comments-sheet.tsx";
import { DocumentLead } from "./item-by.tsx";
import { itemDock } from "./item-dock.tsx";
import { driveOriginalOf } from "./item-downloads.ts";
import { ItemMore } from "./item-more.tsx";
import { itemCategory, itemFlow, leadsWithTitle } from "./item-shape.ts";
import { ItemTop } from "./item-top.tsx";
import { DrivePdf, isPdf } from "./pdf-room.tsx";
import { PictureRoom } from "./picture-room.tsx";
import { PlainFile } from "./plain-file.tsx";
import { TextTools } from "./text-tools.tsx";
import { useTitleGone } from "./title-gone.ts";
import "../../screens/drive/drive.css";
import "../chat/chat.css";
import "../composer/phone-composer.css";
import "../drive/drive.css";
import "../file/file.css";
import "./item.css";
import "./comments.css";

function Shown({ parts }: { parts: ItemParts }): ReactNode {
  const { t } = useI18n();
  const { item, back, manifest, failure, content } = parts;
  if (failure)
    return (
      <PhoneListError
        error={failure.error}
        title={t("phoneScreens.item.failed")}
        text={t("phoneScreens.item.failedHelp")}
        onRetry={failure.onRetry}
      />
    );
  if (manifest?.kind === "file" && filePreview(manifest.blob) === "image")
    return <PictureRoom item={item} file={manifest.blob} back={back} />;
  if (manifest?.kind === "file" && filePreview(manifest.blob) === null) {
    const plain = (
      <PlainFile
        name={manifest.blob.name}
        size={manifest.blob.size}
        mediaType={manifest.blob.mediaType}
        category={itemCategory(item, manifest)}
        original={driveOriginalOf(item.id, manifest.blob)}
      />
    );
    return isPdf(manifest.blob) ? <DrivePdf itemId={item.id} file={manifest.blob} fallback={plain} /> : plain;
  }
  return content;
}

export function ItemRoom(parts: ItemParts) {
  const { item, shell, me, back, manifest, versions, code, page, asksToShare, presentation } = parts;
  const navigate = useNavigate();
  const offline = useOffline();
  const actions = useDriveActions();
  const [open, setOpen] = useState<"more" | "share" | null>(asksToShare ? "share" : null);
  const close = useCallback(() => setOpen(null), []);
  const { side, onSide, comments } = parts;
  const writing = useWriting() !== null;
  const askAbout = useAskAbout(shell, !offline);
  const askSlide = useCallback((slide: number) => askAbout({ slide }), [askAbout]);
  const askPassage = useCallback((quote: string) => askAbout({ quote }), [askAbout]);
  const talk = useCallback(() => onSide("comments"), [onSide]);
  const asks = !offline && !parts.keptAt;
  const slides = useSlideCount(`${item.id}:${versions.shown}`);
  const { gone, follow } = useTitleGone(`${item.id}:${versions.shown}`);
  const showsCode = code?.on ?? false;
  const titled = leadsWithTitle(manifest, showsCode);
  const flow = manifest ? itemFlow(manifest, { code: showsCode, page }) : "under";
  return (
    <PhoneRoom
      parent={back}
      className={`ph-item-room${item.kind === "conversation" ? " ph-thread" : ""}${writing ? " ph-writing" : ""}`}
      top={<ItemTop parts={parts} scrolled={gone} slides={slides.count} onMore={() => setOpen("more")} />}
      dock={writing ? null : itemDock(parts, offline)}
    >
      <TextTools onAskPassage={asks ? askPassage : null}>
        <SlidesPlace
          onPresent={parts.onPresent}
          onAsk={asks ? askSlide : null}
          onComment={parts.keptAt ? null : talk}
          onCount={slides.onCount}
        >
          <EditorLeadContext.Provider
            value={
              titled && manifest?.kind === "artifact" ? (
                <DocumentLead
                  shell={shell}
                  me={me}
                  itemId={item.id}
                  content={manifest.content}
                  version={versions.live ? null : versions.shown}
                />
              ) : null
            }
          >
            <div className="ph-item-body" data-flow={flow} onScrollCapture={follow}>
              <Shown parts={parts} />
            </div>
          </EditorLeadContext.Provider>
        </SlidesPlace>
      </TextTools>
      {open === "more" ? (
        <ItemMore
          parts={parts}
          actions={actions}
          onShare={() => setOpen("share")}
          onStep={(step) => {
            setOpen(null);
            actions.start(step);
          }}
          onGone={() => void navigate(back, { replace: true })}
          onClose={close}
        />
      ) : null}
      {side === "comments" && !parts.keptAt ? (
        <CommentsSheet
          parts={parts}
          onClose={() => {
            comments.focus.onClearFocus();
            onSide(null);
          }}
        />
      ) : null}
      {open === "share" ? <ShareSheet item={shell} onClose={close} /> : null}
      {actions.sheets}
      <PhoneStage>{presentation}</PhoneStage>
    </PhoneRoom>
  );
}
