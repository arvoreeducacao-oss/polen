import "@blocknote/ariakit/style.css";
import "./document.css";
import { FilePanelExtension } from "@blocknote/core/extensions";
import { withCollaboration } from "@blocknote/core/yjs";
import { en, pt } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/ariakit";
import {
  FilePanel,
  FilePanelController,
  FormattingToolbar,
  FormattingToolbarController,
  SuggestionMenuController,
  TableHandlesController,
  UploadTab,
  getFormattingToolbarItems,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useExtension,
  useSelectedBlocks,
  type FilePanelProps,
} from "@blocknote/react";
import { XIcon } from "@phosphor-icons/react";
import { PictureIcon, SparkleIcon, WarningCircleIcon } from "../../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  documentBlockText,
  isSafeDocumentLink,
  polenFileIdOf,
  polenFileUrl,
  type DocumentContent,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../../lib/i18n.tsx";
import {
  EditableImageError,
  ImageFromFiles,
  useEditableImageSource,
  editableImagesKey,
  sharedImageUrl,
  uploadEditableImage,
} from "../images.tsx";
import type { EditableEditorProps } from "../kind-view.tsx";
import { ChangeOverlay } from "../../motion/change-overlay.tsx";
import { WritingCursor } from "../../motion/writing-cursor.tsx";
import { isChangedCell, locateDocumentBlock, locateDocumentText } from "./changed-blocks.ts";
import { renderRoomCursor } from "./document-room.ts";
import { roomUndoExtension } from "./room-undo.ts";
import { documentSchema } from "./document-schema.ts";
import { DocumentToolsContext } from "./document-tools.ts";
import { DocumentFind } from "./find-bar.tsx";
import { findExtension } from "./find-extension.ts";
import { noHiddenRows, sameHiddenRows, type HiddenRows } from "./find-text.ts";
import { fromEditorBlocks, sameBlocks, toEditorBlocks } from "./editor-blocks.ts";
import { useKeptScroll } from "./kept-scroll.ts";
import { DocumentOutline } from "./outline.tsx";
import { FileLinkIcons, openLinkElsewhere, useFileLinkOpening, usePlaceOfLink } from "./file-links.tsx";
import { useMentionChoices, type MentionChoice } from "./mention-choices.ts";
import { MentionMenu } from "./mention-menu.tsx";
import {
  ColumnTypeIcons,
  TypedCellPopover,
  alignEditorColumns,
  onlyRemoteChanges,
  personCellAt,
  toggleCheckCell,
  typedCellAt,
  typedTableHandle,
  type CellTarget,
} from "./table-columns.tsx";
import { typingFromInput, typingFromKey, typingFromTransfer } from "./person-cell-input.ts";
import { seedColumnCells, tableColumnsOf } from "./table-column-cells.ts";
import { seedRowIds, tableRowIdsOf } from "./table-row-ids.ts";
import { useDriveLink, useDriveStatus } from "../../../drive/api.ts";
import { shareableDriveUrl } from "../../../drive/share-link.ts";
import { useCompanyAccount } from "../../../welcome/account.ts";
import { TableViewBars, type TableRowsById } from "./table-view-bar.tsx";
import { RowCommentMarks, useRowComments } from "./row-comments.tsx";
import { BlockCommentMarks, useBlockComments } from "./block-comments.tsx";

const schema = documentSchema;

type EditorBlock = typeof schema.PartialBlock;

const compactToolbarKeys = new Set([
  "blockTypeSelect",
  "tableCellMergeButton",
  "boldStyleButton",
  "italicStyleButton",
  "underlineStyleButton",
  "strikeStyleButton",
  "createLinkButton",
  "fileCaptionButton",
  "fileDeleteButton",
]);

type ImageProblem = "type" | "size" | "failed";

const imageProblemKeys: Record<ImageProblem, MessageKey> = {
  type: "work.editable.images.wrongType",
  size: "work.editable.images.tooLarge",
  failed: "work.editable.images.failed",
};

function ReplaceImageButton() {
  const components = useComponentsContext();
  const editor = useBlockNoteEditor();
  const panel = useExtension(FilePanelExtension);
  const selected = useSelectedBlocks(editor);
  const { t } = useI18n();
  const [block] = selected;
  if (!components || selected.length !== 1 || block?.type !== "image") return null;
  return (
    <components.FormattingToolbar.Button
      mainTooltip={t("work.document.image.replace")}
      label={t("work.document.image.replace")}
      icon={<PictureIcon size={16} />}
      onClick={() => panel.showMenu(block.id)}
    />
  );
}

function PolenFilePanel({ blockId }: FilePanelProps) {
  const { t } = useI18n();
  const editor = useBlockNoteEditor();
  const panel = useExtension(FilePanelExtension);
  return (
    <FilePanel
      blockId={blockId}
      tabs={[
        {
          name: t("work.document.image.upload"),
          tabPanel: <UploadTab blockId={blockId} setLoading={() => undefined} />,
        },
        {
          name: t("work.editable.images.fromFiles"),
          tabPanel: (
            <div className="document-image-picker">
              <ImageFromFiles
                onPick={({ fileId, name }) => {
                  editor.updateBlock(blockId, { props: { url: polenFileUrl(fileId), name } } as never);
                  panel.closeMenu();
                }}
              />
            </div>
          ),
        },
      ]}
    />
  );
}

const noTargets: readonly string[] = [];

const maxLabelLength = 80;
const maxTargets = 200;
const roomImageWaitMs = 20_000;

function selectionLabel(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > maxLabelLength ? `“${flat.slice(0, maxLabelLength - 1).trimEnd()}…”` : `“${flat}”`;
}

function AskPolenButton({ onAsk }: { onAsk: () => void }) {
  const components = useComponentsContext();
  const { t } = useI18n();
  if (!components) return null;
  return (
    <components.FormattingToolbar.Button
      className="document-ask"
      mainTooltip={t("work.document.askPolenHelp")}
      label={t("work.document.askPolen")}
      onClick={onAsk}
    >
      <SparkleIcon size={16} />
      <span>{t("work.document.askPolen")}</span>
    </components.FormattingToolbar.Button>
  );
}

export default function DocumentEditor({
  artifactId,
  version,
  content,
  readOnly,
  theme,
  onChange,
  onAskPolen,
  changed = null,
  writing = null,
  room = null,
}: EditableEditorProps<DocumentContent>) {
  const locked = room ? readOnly || !room.canWrite : readOnly;
  const { t, locale } = useI18n();
  const Tools = useContext(DocumentToolsContext);
  const imageSource = useEditableImageSource();
  const imageSourceNow = useRef(imageSource);
  imageSourceNow.current = imageSource;
  const client = useQueryClient();
  const host = useRef<HTMLDivElement>(null);
  const [imageProblem, setImageProblem] = useState<ImageProblem | null>(null);
  const forgetProblem = useCallback(() => setImageProblem(null), []);
  const placeOfLink = usePlaceOfLink();
  const openFileLink = useFileLinkOpening(placeOfLink);
  const openFileLinkNow = useRef(openFileLink);
  openFileLinkNow.current = openFileLink;
  const editorOptions = {
    schema,
    dictionary: locale.startsWith("pt") ? pt : en,
    links: {
      isValidLink: isSafeDocumentLink,
      onClick: (event: MouseEvent) => openFileLinkNow.current(event) || openLinkElsewhere(event),
    },
    tables: { headers: true },
    resolveFileUrl: async (url: string) => {
      const fileId = polenFileIdOf(url);
      if (!fileId) return "";
      return room
        ? sharedImageUrl(fileId, () => imageSourceNow.current, roomImageWaitMs)
        : imageSourceNow.current(fileId);
    },
    uploadFile: async (file: File) => {
      try {
        const uploaded = await uploadEditableImage(file);
        setImageProblem(null);
        void client.invalidateQueries({ queryKey: editableImagesKey });
        return polenFileUrl(uploaded.fileId);
      } catch (error) {
        setImageProblem(error instanceof EditableImageError ? error.problem : "failed");
        throw error;
      }
    },
  };
  const editor = useCreateBlockNote(
    room
      ? withCollaboration({
          ...editorOptions,
          extensions: [roomUndoExtension, findExtension],
          collaboration: {
            fragment: room.fragment,
            user: room.user,
            provider: { awareness: room.awareness },
            renderCursor: renderRoomCursor,
            showCursorLabels: "activity",
          },
        })
      : {
          ...editorOptions,
          extensions: [findExtension],
          initialContent: content.blocks.length > 0 ? toEditorBlocks<EditorBlock>(content.blocks) : undefined,
        },
    [room],
  );
  useKeptScroll(host, editor);
  const shown = useRef(content.blocks);
  const replacing = useRef(false);
  const driveLink = useDriveLink("artifact", artifactId, !readOnly && !room);
  const driveItemId = room ? artifactId : (driveLink.data?.itemId ?? null);
  const driveStatus = useDriveStatus();
  const selfId = driveStatus.data?.state === "ready" ? driveStatus.data.person.id : null;
  const account = useCompanyAccount(selfId !== null).data;
  const mention = useCallback(
    (choice: MentionChoice | string) => {
      if (typeof choice === "string") return editor.insertInlineContent([choice]);
      const { person, file } = choice;
      const chosen = person
        ? { type: "mention" as const, props: { personId: person.personId, name: person.name, variant: "" } }
        : {
            type: "link" as const,
            href: shareableDriveUrl(
              { id: file.id, kind: file.folder ? "folder" : "file" },
              account,
              window.location.origin,
            ),
            content: file.title,
          };
      editor.insertInlineContent([chosen, " "]);
    },
    [editor, account],
  );
  const mentions = useMentionChoices(driveItemId, selfId, mention);
  const [shownRows, setShownRows] = useState<TableRowsById>(() => new Map());
  const [hiddenRows, setHiddenRows] = useState<HiddenRows>(noHiddenRows);
  const keepHiddenRows = useCallback(
    (rows: HiddenRows) => setHiddenRows((known) => (sameHiddenRows(known, rows) ? known : rows)),
    [],
  );
  const rowComments = useRowComments();
  const blockComments = useBlockComments();
  const [cellTarget, setCellTarget] = useState<CellTarget | null>(null);
  const [typedOpenings, setTypedOpenings] = useState(0);
  const closeCell = useCallback(() => setCellTarget(null), []);
  const tableHandle = useMemo(() => typedTableHandle(host, setCellTarget), []);
  const openCell = useCallback(
    (element: EventTarget | null) => {
      const target = typedCellAt(editor, element);
      if (locked) {
        if (target?.view) setCellTarget(target);
        return target?.view === true;
      }
      if (target && toggleCheckCell(editor, target)) return true;
      if (target) setCellTarget(target);
      return target !== null;
    },
    [editor, locked],
  );

  useEffect(() => {
    const root = host.current;
    if (!root || locked) return;
    const personCellOf = (event: Event) => {
      if (!(event.target instanceof HTMLElement) || !event.target.isContentEditable) return null;
      if (event.type === "drop") return personCellAt(editor, event.target);
      const anchor = window.getSelection()?.anchorNode;
      return personCellAt(editor, anchor instanceof Element ? anchor : (anchor?.parentElement ?? null));
    };
    const block = (event: Event, query?: string) => {
      const target = personCellOf(event);
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      setTypedOpenings((count) => count + 1);
      setCellTarget(query ? { ...target, query } : target);
    };
    const typed = (event: KeyboardEvent) => {
      const typing = typingFromKey(event);
      if (typing) block(event, typing.query);
    };
    const inserted = (event: InputEvent) => {
      const typing = typingFromInput(event);
      if (typing) block(event, typing.query);
    };
    const pasted = (event: ClipboardEvent) =>
      block(event, typingFromTransfer(event.clipboardData?.getData("text/plain")).query);
    const dropped = (event: DragEvent) =>
      block(event, typingFromTransfer(event.dataTransfer?.getData("text/plain")).query);
    root.addEventListener("keydown", typed, true);
    root.addEventListener("beforeinput", inserted, true);
    root.addEventListener("paste", pasted, true);
    root.addEventListener("drop", dropped, true);
    return () => {
      root.removeEventListener("keydown", typed, true);
      root.removeEventListener("beforeinput", inserted, true);
      root.removeEventListener("paste", pasted, true);
      root.removeEventListener("drop", dropped, true);
    };
  }, [editor, locked]);

  useEffect(() => {
    if (!room) return;
    return room.bridge.attach({
      read: () => {
        const doc = editor.prosemirrorState.doc;
        return fromEditorBlocks(editor.document, tableRowIdsOf(doc), tableColumnsOf(doc));
      },
      apply: ({ update, insert, remove }) => {
        editor.transact(() => {
          for (const id of remove) if (editor.getBlock(id)) editor.removeBlocks([id]);
          for (const block of update) {
            const [next] = toEditorBlocks<EditorBlock>([block]);
            if (next && editor.getBlock(block.id)) editor.updateBlock(block.id, next);
          }
          for (const { after, block } of insert) {
            const [next] = toEditorBlocks<EditorBlock>([block]);
            const target = after && editor.getBlock(after) ? after : editor.document.at(-1)?.id;
            if (next && target) editor.insertBlocks([next], target, "after");
          }
        });
      },
    });
  }, [editor, room]);

  useEffect(() => {
    if (room) return;
    seedRowIds(editor);
    seedColumnCells(editor);
  }, [editor, room]);

  useEffect(() => {
    if (room || sameBlocks(content.blocks, shown.current)) return;
    shown.current = content.blocks;
    replacing.current = true;
    try {
      editor.replaceBlocks(
        editor.document,
        content.blocks.length > 0 ? toEditorBlocks<EditorBlock>(content.blocks) : [{}],
      );
    } finally {
      replacing.current = false;
    }
  }, [content, editor, room]);

  const emit = useCallback(
    (_changed: unknown, context?: { getChanges(): readonly { source: { type: string } }[] }) => {
      if (replacing.current) return;
      const remote = context ? onlyRemoteChanges(context.getChanges()) : false;
      if (!locked && !remote && alignEditorColumns(editor)) return;
      const doc = editor.prosemirrorState.doc;
      const blocks = fromEditorBlocks(editor.document, tableRowIdsOf(doc), tableColumnsOf(doc));
      if (sameBlocks(blocks, shown.current)) return;
      shown.current = blocks;
      onChange({ schemaVersion: 1, blocks });
    },
    [editor, onChange, locked],
  );

  const changedCellLabel = useCallback(
    (target: string) => (isChangedCell(target) ? t("work.document.cell.changedNow", { name: brand.name }) : null),
    [t],
  );

  const ask = useCallback(() => {
    const selected = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
    const blocks = fromEditorBlocks(selected);
    const label =
      selectionLabel(editor.getSelectedText()) ||
      selectionLabel(blocks.map(documentBlockText).join(" ")) ||
      t("work.document.emptySelection");
    onAskPolen?.({
      artifactId,
      version,
      targets: blocks.map((block) => block.id).slice(0, maxTargets),
      label,
    });
  }, [artifactId, editor, onAskPolen, t, version]);

  return (
    <div
      className="document-editor"
      ref={host}
      onClick={(event) => {
        if (locked && openFileLink(event.nativeEvent)) return;
        openCell(event.target);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.shiftKey || cellTarget) return;
        const anchor = window.getSelection()?.anchorNode;
        const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
        if (openCell(element)) event.preventDefault();
      }}
    >
      {imageProblem && !Tools ? (
        <div className="notice editable-notice document-image-problem" role="alert">
          <WarningCircleIcon size={18} />
          <div className="nx">{t(imageProblemKeys[imageProblem])}</div>
          <button
            className="ib"
            aria-label={t("work.document.image.dismiss")}
            title={t("work.document.image.dismiss")}
            onClick={() => setImageProblem(null)}
          >
            <XIcon size={15} />
          </button>
        </div>
      ) : null}
      {Tools ? null : <DocumentOutline editor={editor} host={host} />}
      <FileLinkIcons editor={editor} placeOf={placeOfLink} />
      <DocumentFind editor={editor} host={host} artifactId={artifactId} locked={locked} hidden={hiddenRows} />
      <BlockNoteView
        editor={editor}
        editable={!locked}
        theme={theme}
        onChange={emit}
        formattingToolbar={false}
        filePanel={false}
        tableHandles={false}
        sideMenu={Tools === null}
        className="document-view"
      >
        {locked ? null : <FilePanelController filePanel={PolenFilePanel} />}
        {locked ? null : <TableHandlesController tableHandle={tableHandle} />}
        {locked ? null : (
          <SuggestionMenuController
            triggerCharacter="@"
            getItems={mentions.find}
            suggestionMenuComponent={MentionMenu}
            onItemClick={mentions.pick}
          />
        )}
        {Tools ? null : (
          <FormattingToolbarController
            formattingToolbar={() => (
              <FormattingToolbar>
                {getFormattingToolbarItems().filter((item) => compactToolbarKeys.has(String(item.key)))}
                <ReplaceImageButton key="replaceImage" />
                {onAskPolen ? <AskPolenButton key="askPolen" onAsk={ask} /> : null}
              </FormattingToolbar>
            )}
          />
        )}
      </BlockNoteView>
      {Tools ? (
        <Tools
          artifactId={artifactId}
          editor={editor}
          host={host}
          locked={locked}
          comments={blockComments}
          onAsk={onAskPolen ? ask : null}
          problem={imageProblem ? t(imageProblemKeys[imageProblem]) : null}
          onProblemSeen={forgetProblem}
        />
      ) : null}
      <TableViewBars
        editor={editor}
        host={host}
        artifactId={artifactId}
        onRows={setShownRows}
        onHiddenRows={keepHiddenRows}
      />
      <ColumnTypeIcons editor={editor} host={host} shownRows={shownRows} />
      {rowComments ? <RowCommentMarks editor={editor} host={host} comments={rowComments} /> : null}
      {blockComments ? <BlockCommentMarks editor={editor} host={host} comments={blockComments} /> : null}
      {cellTarget ? (
        <TypedCellPopover
          key={typedOpenings}
          editor={editor}
          target={cellTarget}
          itemId={driveItemId}
          readOnly={locked}
          onClose={closeCell}
        />
      ) : null}
      <ChangeOverlay
        host={host}
        targets={changed?.targets ?? noTargets}
        phase={changed?.phase ?? null}
        locate={locateDocumentBlock}
        labelFor={changedCellLabel}
      />
      {writing ? (
        <WritingCursor host={host} focus={writing.focus} revision={content} locate={locateDocumentText} />
      ) : null}
    </div>
  );
}
