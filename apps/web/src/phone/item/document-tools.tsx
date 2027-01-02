import { insertOrUpdateBlockForSlashMenu } from "@blocknote/core";
import { useEditorState } from "@blocknote/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUUpLeftIcon,
  ArrowUUpRightIcon,
  ListBulletsIcon,
  ListNumbersIcon,
  QuotesIcon,
  SubtitlesIcon,
  TextBIcon,
  TextHIcon,
  TextHOneIcon,
  TextHThreeIcon,
  TextHTwoIcon,
  TextIndentIcon,
  TextItalicIcon,
  TextOutdentIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
  type Icon,
} from "@phosphor-icons/react";
import { CheckSquareIcon, LinkIcon, PictureIcon, TableIcon, TrashIcon } from "../../components/icons.tsx";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isSafeDocumentLink } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { blockPassageOf } from "../../screens/work/editable/document/block-comments.tsx";
import type { DocumentEditorBlock } from "../../screens/work/editable/document/document-schema.ts";
import type { DocumentBlockEditor, DocumentToolsProps } from "../../screens/work/editable/document/document-tools.ts";
import { NameForm } from "../name-form.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { holdWriting } from "../writing.ts";
import { headingOf, isTextBlock, linkAddress, nextHeading, nextKind, type TextBlockKind } from "./block-shape.ts";
import { AskedOutline } from "./outline-sheet.tsx";
import { PassageBar } from "./passage-bar.tsx";

type TextStyle = "bold" | "italic" | "underline" | "strike";
type ToolSheet = "link" | "caption";

const headingIcons: Record<number, Icon> = { 1: TextHOneIcon, 2: TextHTwoIcon, 3: TextHThreeIcon };
const pictureTypes = "image/png,image/jpeg,image/gif,image/webp";
const maxLinkLength = 2_000;
const maxCaptionLength = 300;
const roomAround = { top: 112, right: 0, bottom: 96, left: 0 };

function chosenBlocks(editor: DocumentBlockEditor) {
  return editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
}

function toolState(editor: DocumentBlockEditor) {
  const blocks = chosenBlocks(editor);
  const texts = blocks.filter((block) => isTextBlock(block.type));
  const [first] = blocks;
  const styles = editor.getActiveStyles();
  return {
    kinds: texts.map((block) => block.type as string),
    heading: first ? headingOf(first) : null,
    isPicture: blocks.length === 1 && first?.type === "image",
    styles: {
      bold: styles.bold === true,
      italic: styles.italic === true,
      underline: styles.underline === true,
      strike: styles.strike === true,
    },
    linked: Boolean(editor.getSelectedLinkUrl()),
    canNest: editor.canNestBlock(),
    canUnnest: editor.canUnnestBlock(),
  };
}

function Tool({
  icon: ToolIcon,
  label,
  on,
  disabled = false,
  onUse,
}: {
  icon: Icon;
  label: string;
  on?: boolean;
  disabled?: boolean;
  onUse: () => void;
}) {
  return (
    <button
      type="button"
      className="ph-doc-tool"
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={() => {
        feel("pick");
        onUse();
      }}
    >
      <ToolIcon size={24} weight="bold" aria-hidden="true" />
    </button>
  );
}

function ToolRow({
  editor,
  sending,
  onPicture,
  onSheet,
}: {
  editor: DocumentBlockEditor;
  sending: boolean;
  onPicture: (blockId: string | null) => void;
  onSheet: (sheet: ToolSheet) => void;
}) {
  const { t } = useI18n();
  const state = useEditorState({ editor, selector: ({ editor: current }) => toolState(current) });
  const { kinds, heading, styles, isPicture } = state;
  const noText = kinds.length === 0;

  const turnInto = (kind: TextBlockKind, props: Record<string, unknown> = {}) =>
    editor.transact(() => {
      for (const block of chosenBlocks(editor))
        if (isTextBlock(block.type)) editor.updateBlock(block, { type: kind, props } as DocumentEditorBlock);
    });
  const turnHeading = () => {
    const level = nextHeading(heading);
    if (level === null) turnInto("paragraph");
    else turnInto("heading", { level });
  };
  const listTool = (icon: Icon, label: MessageKey, kind: TextBlockKind) => (
    <Tool
      icon={icon}
      label={t(label)}
      on={!noText && kinds.every((each) => each === kind)}
      disabled={noText}
      onUse={() => turnInto(nextKind(kinds, kind))}
    />
  );
  const styleTool = (icon: Icon, label: MessageKey, style: TextStyle) => (
    <Tool
      icon={icon}
      label={t(label)}
      on={styles[style]}
      disabled={isPicture}
      onUse={() => editor.toggleStyles({ [style]: true })}
    />
  );
  const addTable = () =>
    insertOrUpdateBlockForSlashMenu(editor, {
      type: "table",
      content: { type: "tableContent", rows: [{ cells: ["", "", ""] }, { cells: ["", "", ""] }] },
    } as DocumentEditorBlock);

  const undo = <Tool icon={ArrowUUpLeftIcon} label={t("phoneScreens.doc.undo")} onUse={() => editor.undo()} />;
  const placing = (
    <>
      <Tool icon={ArrowUpIcon} label={t("phoneScreens.doc.up")} onUse={() => editor.moveBlocksUp()} />
      <Tool icon={ArrowDownIcon} label={t("phoneScreens.doc.down")} onUse={() => editor.moveBlocksDown()} />
      <Tool
        icon={TrashIcon}
        label={t("phoneScreens.doc.remove")}
        onUse={() => editor.removeBlocks(chosenBlocks(editor))}
      />
    </>
  );

  if (isPicture)
    return (
      <>
        <Tool
          icon={PictureIcon}
          label={t("work.document.image.replace")}
          disabled={sending}
          onUse={() => onPicture(chosenBlocks(editor)[0]?.id ?? null)}
        />
        <Tool icon={SubtitlesIcon} label={t("phoneScreens.doc.caption")} onUse={() => onSheet("caption")} />
        {undo}
        {placing}
      </>
    );
  return (
    <>
      <Tool
        icon={heading === null ? TextHIcon : (headingIcons[heading] ?? TextHIcon)}
        label={
          heading === null ? t("phoneScreens.doc.heading") : t("phoneScreens.doc.headingLevel", { level: heading })
        }
        on={heading !== null}
        disabled={noText}
        onUse={turnHeading}
      />
      {styleTool(TextBIcon, "phoneScreens.doc.bold", "bold")}
      {listTool(ListBulletsIcon, "phoneScreens.doc.bullets", "bulletListItem")}
      {listTool(CheckSquareIcon, "phoneScreens.doc.checks", "checkListItem")}
      <Tool icon={TableIcon} label={t("phoneScreens.doc.table")} onUse={addTable} />
      <Tool
        icon={PictureIcon}
        label={t(sending ? "phoneScreens.doc.sendingPicture" : "phoneScreens.doc.picture")}
        disabled={sending}
        onUse={() => onPicture(null)}
      />
      {undo}
      <Tool icon={ArrowUUpRightIcon} label={t("phoneScreens.doc.redo")} onUse={() => editor.redo()} />
      {styleTool(TextItalicIcon, "phoneScreens.doc.italic", "italic")}
      {styleTool(TextUnderlineIcon, "phoneScreens.doc.underline", "underline")}
      {styleTool(TextStrikethroughIcon, "phoneScreens.doc.strike", "strike")}
      <Tool icon={LinkIcon} label={t("phoneScreens.doc.link")} on={state.linked} onUse={() => onSheet("link")} />
      {listTool(ListNumbersIcon, "phoneScreens.doc.numbers", "numberedListItem")}
      {listTool(QuotesIcon, "phoneScreens.doc.quote", "quote")}
      <Tool
        icon={TextIndentIcon}
        label={t("phoneScreens.doc.indent")}
        disabled={!state.canNest}
        onUse={() => editor.nestBlock()}
      />
      <Tool
        icon={TextOutdentIcon}
        label={t("phoneScreens.doc.outdent")}
        disabled={!state.canUnnest}
        onUse={() => editor.unnestBlock()}
      />
      {placing}
    </>
  );
}

function LinkSheet({ editor, onClose }: { editor: DocumentBlockEditor; onClose: () => void }) {
  const { t } = useI18n();
  const [link] = useState(() => editor.getLinkMarkAtPos(editor.prosemirrorState.selection.anchor) ?? null);
  return (
    <Sheet title={t("phoneScreens.doc.link")} onClose={onClose}>
      {(done) => (
        <>
          <NameForm
            label={t("phoneScreens.doc.linkAddress")}
            placeholder="https://"
            inputMode="url"
            initial={link?.href ?? ""}
            maxLength={maxLinkLength}
            submit={t("common.save")}
            failed={t("phoneScreens.doc.linkWrong")}
            onDone={done}
            onSave={async (typed) => {
              const address = linkAddress(typed);
              if (!isSafeDocumentLink(address)) throw new Error("The address is not a link.");
              if (editor.getSelectedText()) editor.createLink(address);
              else if (link) editor.editLink(address, link.text);
              else editor.createLink(address, typed.trim());
            }}
          />
          {link ? (
            <button
              type="button"
              className="ph-bt full danger ph-unlink"
              onClick={() => {
                feel("done");
                editor.deleteLink();
                done();
              }}
            >
              {t("phoneScreens.doc.unlink")}
            </button>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

function CaptionSheet({ editor, onClose }: { editor: DocumentBlockEditor; onClose: () => void }) {
  const { t } = useI18n();
  const [picture] = useState(() => chosenBlocks(editor).find((block) => block.type === "image") ?? null);
  const before = picture?.type === "image" ? picture.props.caption : "";
  return (
    <Sheet title={t("phoneScreens.doc.caption")} onClose={onClose}>
      {(done) => (
        <NameForm
          label={t("phoneScreens.doc.caption")}
          initial={before}
          clears
          maxLength={maxCaptionLength}
          submit={t("common.save")}
          failed={t("common.somethingWrong")}
          onDone={done}
          onSave={async (caption) => {
            if (!picture || !editor.getBlock(picture.id)) throw new Error("The picture is gone.");
            editor.updateBlock(picture.id, { type: "image", props: { caption } });
          }}
        />
      )}
    </Sheet>
  );
}

function useKeptInSight(editor: DocumentBlockEditor, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const view = editor.prosemirrorView;
    view.setProps({ scrollThreshold: roomAround, scrollMargin: roomAround });
    const follow = () => {
      if (!view.isDestroyed) view.dispatch(view.state.tr.scrollIntoView());
    };
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", follow);
    return () => viewport?.removeEventListener("resize", follow);
  }, [editor, on]);
}

export function DocumentTools({
  artifactId,
  editor,
  host,
  locked,
  comments,
  onAsk,
  problem,
  onProblemSeen,
}: DocumentToolsProps) {
  const { t } = useI18n();
  const [focused, setFocused] = useState(() => editor.isFocused());
  const [sheet, setSheet] = useState<ToolSheet | null>(null);
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const replaced = useRef<string | null>(null);
  const writing = !locked && (focused || sheet !== null);

  useEffect(() => editor.onFocusChange((_, { focused: now }) => setFocused(now)), [editor]);
  useEffect(() => (writing ? holdWriting({ done: () => editor.blur() }) : undefined), [editor, writing]);
  useKeptInSight(editor, writing);
  useEffect(() => {
    if (!problem) return;
    feel("wrong");
    showToast({ text: problem });
    onProblemSeen();
  }, [problem, onProblemSeen]);

  const closeSheet = () => {
    setSheet(null);
    editor.focus();
  };
  const send = async (file: File) => {
    const target = replaced.current;
    setSending(true);
    try {
      const url = await editor.uploadFile?.(file);
      if (typeof url !== "string") return;
      const props = { url, name: file.name };
      if (target && editor.getBlock(target)) editor.updateBlock(target, { type: "image", props });
      else if (!target) insertOrUpdateBlockForSlashMenu(editor, { type: "image", props });
      feel("done");
    } catch {
      return;
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <PassageBar
        container={host}
        onAsk={onAsk}
        commentOn={(range) => {
          const anchor = comments?.canComment && host.current ? blockPassageOf(range, host.current) : null;
          return anchor && comments ? () => comments.onComment(anchor) : null;
        }}
      />
      {locked ? null : (
        <input
          ref={picker}
          type="file"
          accept={pictureTypes}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void send(file);
          }}
        />
      )}
      {writing
        ? createPortal(
            <div
              className="ph-doc-tools ph-glass"
              role="toolbar"
              aria-label={t("phoneScreens.doc.tools")}
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
            >
              <div className="ph-doc-tools-row">
                <ToolRow
                  editor={editor}
                  sending={sending}
                  onPicture={(blockId) => {
                    replaced.current = blockId;
                    picker.current?.click();
                  }}
                  onSheet={setSheet}
                />
              </div>
            </div>,
            document.body,
          )
        : null}
      <AskedOutline artifactId={artifactId} editor={editor} host={host} />
      {sheet === "link" ? <LinkSheet editor={editor} onClose={closeSheet} /> : null}
      {sheet === "caption" ? <CaptionSheet editor={editor} onClose={closeSheet} /> : null}
    </>
  );
}
