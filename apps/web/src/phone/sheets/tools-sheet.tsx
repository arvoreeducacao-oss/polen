import {
  ArrowLeftIcon,
  ArrowLineDownIcon,
  ArrowLineLeftIcon,
  ArrowLineRightIcon,
  ArrowLineUpIcon,
  ArrowRightIcon,
  ArrowUDownLeftIcon,
  ArrowsHorizontalIcon,
  ArrowsInLineHorizontalIcon,
  ArrowsOutLineHorizontalIcon,
  PlusIcon,
  TabsIcon,
  TextAUnderlineIcon,
  TextBIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
} from "@phosphor-icons/react";
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  ClipboardIcon,
  ClipboardTextIcon,
  CopyIcon,
  EraserIcon,
  GridFourIcon,
  PaintBucketIcon,
  PencilSimpleIcon,
  RowsIcon,
  ScissorsIcon,
  SnowflakeIcon,
  SparkleIcon,
  TrashIcon,
} from "../../components/icons.tsx";
import { BorderStyleTypes, IUniverInstanceService, WrapStrategy } from "@univerjs/core";
import {
  ClearSelectionContentCommand,
  CopySheetCommand,
  InsertColAfterCommand,
  InsertColBeforeCommand,
  InsertRowAfterCommand,
  InsertRowBeforeCommand,
  InsertSheetCommand,
  RemoveColCommand,
  RemoveRowCommand,
  RemoveSheetCommand,
  ResetBackgroundColorCommand,
  ResetTextColorCommand,
  SetBackgroundColorCommand,
  SetBoldCommand,
  SetHorizontalTextAlignCommand,
  SetItalicCommand,
  SetStrikeThroughCommand,
  SetTextColorCommand,
  SetTextWrapCommand,
  SetWorksheetNameCommand,
  SetWorksheetOrderCommand,
} from "@univerjs/sheets";
import { AddDecimalCommand, SubtractDecimalCommand } from "@univerjs/sheets-numfmt";
import {
  SetWorksheetColAutoWidthCommand,
  SheetCopyCommand,
  SheetCutCommand,
  SheetPasteCommand,
  SheetPasteValueCommand,
} from "@univerjs/sheets-ui";
import type { ReactNode } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import { columnLetters, maxSheetNameLength, maxWorkbookSheets, SheetName } from "@polen/shared/spreadsheet";
import { useI18n } from "../../lib/i18n.tsx";
import {
  borderColor,
  fillSwatches,
  numberFormats,
  textSwatches,
} from "../../screens/work/editable/spreadsheet/sheet-formats.ts";
import { menuCounts } from "../../screens/work/editable/spreadsheet/sheet-menu-labels.ts";
import { alignments, borderChoices, useActiveState } from "../../screens/work/editable/spreadsheet/sheet-tool-state.ts";
import type { SheetEngine } from "../../screens/work/editable/spreadsheet/sheet-tools.ts";
import type { SpreadsheetSelection } from "../../screens/work/editable/spreadsheet/sheet-toolbar.tsx";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import { NameForm } from "../name-form.tsx";
import { ChoiceRow, OpenRow } from "../rows.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import type { Totals } from "./cell-entry.ts";
import type { SheetTab } from "./use-chosen.ts";

type Page = "all" | "text" | "fill" | "borders" | "freeze" | "lines" | "tabs" | "rename" | "remove";
type Run = (id: string, params?: object) => Promise<boolean>;

const unitId = "polen-workbook";
const pageTitles: Record<Exclude<Page, "all">, MessageKey> = {
  text: "sheets.textColor",
  fill: "sheets.fill",
  borders: "sheets.borders",
  freeze: "sheets.freeze",
  lines: "phoneScreens.sheets.lines",
  tabs: "phoneScreens.sheets.tab",
  rename: "phoneScreens.sheets.tabName",
  remove: "sheets.menu.deleteSheet",
};

function Tile({
  label,
  pressed,
  onUse,
  children,
}: {
  label: string;
  pressed?: boolean;
  onUse: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="ph-sheet-tile"
      aria-label={label}
      aria-pressed={pressed}
      onClick={() => {
        feel("pick");
        onUse();
      }}
    >
      {children}
    </button>
  );
}

function Swatches({
  colors,
  none,
  onPick,
  onNone,
}: {
  colors: readonly string[];
  none: string;
  onPick: (color: string) => void;
  onNone: () => void;
}) {
  return (
    <>
      <div className="ph-sheet-swatches">
        {colors.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            style={{ background: color }}
            onClick={() => {
              feel("pick");
              onPick(color);
            }}
          />
        ))}
      </div>
      <button
        type="button"
        className="ph-bt full"
        onClick={() => {
          feel("pick");
          onNone();
        }}
      >
        {none}
      </button>
    </>
  );
}

function Tiles({ engine, selection, run }: { engine: SheetEngine; selection: SpreadsheetSelection; run: Run }) {
  const { t, locale } = useI18n();
  const { api } = engine;
  const active = useActiveState(api, selection);
  const formats = numberFormats(locale);
  const point = locale === "pt-BR" ? "," : ".";
  const range = () => api.getActiveWorkbook()?.getActiveRange() ?? null;
  return (
    <div className="ph-sheet-tiles" role="toolbar" aria-label={t("sheets.tools")}>
      <Tile label={t("sheets.undo")} onUse={() => void api.undo()}>
        <ArrowCounterClockwiseIcon size={22} weight="bold" aria-hidden="true" />
      </Tile>
      <Tile label={t("sheets.redo")} onUse={() => void api.redo()}>
        <ArrowClockwiseIcon size={22} weight="bold" aria-hidden="true" />
      </Tile>
      <Tile label={t("sheets.bold")} pressed={active.bold} onUse={() => void run(SetBoldCommand.id)}>
        <TextBIcon size={22} weight="bold" aria-hidden="true" />
      </Tile>
      <Tile label={t("sheets.italic")} pressed={active.italic} onUse={() => void run(SetItalicCommand.id)}>
        <TextItalicIcon size={22} weight="bold" aria-hidden="true" />
      </Tile>
      <Tile
        label={t("sheets.strikethrough")}
        pressed={active.strike}
        onUse={() => void run(SetStrikeThroughCommand.id)}
      >
        <TextStrikethroughIcon size={22} weight="bold" aria-hidden="true" />
      </Tile>
      {alignments.map(({ value, label, Icon }) => (
        <Tile
          key={value}
          label={t(label)}
          pressed={active.align === value}
          onUse={() => void run(SetHorizontalTextAlignCommand.id, { value })}
        >
          <Icon size={22} weight="bold" />
        </Tile>
      ))}
      <Tile
        label={t("sheets.wrapOn")}
        pressed={active.wrap}
        onUse={() =>
          void run(SetTextWrapCommand.id, { value: active.wrap ? WrapStrategy.OVERFLOW : WrapStrategy.WRAP })
        }
      >
        <ArrowUDownLeftIcon size={22} weight="bold" aria-hidden="true" />
      </Tile>
      <Tile
        label={t(active.merged ? "sheets.unmerge" : "sheets.merge")}
        pressed={active.merged}
        onUse={() => {
          const chosen = range();
          if (chosen?.isPartOfMerge()) chosen.breakApart();
          else chosen?.merge();
        }}
      >
        {active.merged ? (
          <ArrowsOutLineHorizontalIcon size={22} weight="bold" aria-hidden="true" />
        ) : (
          <ArrowsInLineHorizontalIcon size={22} weight="bold" aria-hidden="true" />
        )}
      </Tile>
      <Tile label={t("sheets.currency")} onUse={() => void range()?.setNumberFormat(formats.currency)}>
        {formats.currencySymbol}
      </Tile>
      <Tile label={t("sheets.percent")} onUse={() => void range()?.setNumberFormat(formats.percent)}>
        %
      </Tile>
      <Tile label={t("sheets.decimalsLess")} onUse={() => void run(SubtractDecimalCommand.id)}>
        <span className="ph-sheet-decimals" aria-hidden="true">
          {point}0
          <ArrowLeftIcon size={13} weight="bold" />
        </span>
      </Tile>
      <Tile label={t("sheets.decimalsMore")} onUse={() => void run(AddDecimalCommand.id)}>
        <span className="ph-sheet-decimals" aria-hidden="true">
          {point}00
          <ArrowRightIcon size={13} weight="bold" />
        </span>
      </Tile>
    </div>
  );
}

function FreezeRows({ engine, selection }: { engine: SheetEngine; selection: SpreadsheetSelection }) {
  const { t } = useI18n();
  const { api } = engine;
  const { row, column, frozenRows, frozenColumns } = useActiveState(api, selection);
  const sheet = () => api.getActiveWorkbook()?.getActiveSheet() ?? null;
  const choice = (label: string, frozen: number, count: number, freeze: (count: number) => void) => (
    <ChoiceRow key={label} label={label} chosen={frozen === count} onPick={() => freeze(count)} />
  );
  const rows = (count: number) => void sheet()?.setFrozenRows(count);
  const columns = (count: number) => void sheet()?.setFrozenColumns(count);
  return (
    <>
      <div role="radiogroup" aria-label={t("phoneScreens.sheets.freezeRows")}>
        {choice(t("sheets.freezeNoRows"), frozenRows, 0, rows)}
        {choice(t("sheets.freezeFirstRow"), frozenRows, 1, rows)}
        {row > 0 ? choice(t("sheets.freezeRowsTo", { row: row + 1 }), frozenRows, row + 1, rows) : null}
      </div>
      <div className="ph-sheet-next" role="radiogroup" aria-label={t("phoneScreens.sheets.freezeColumns")}>
        {choice(t("sheets.freezeNoColumns"), frozenColumns, 0, columns)}
        {choice(t("sheets.freezeFirstColumn"), frozenColumns, 1, columns)}
        {column > 0
          ? choice(t("sheets.freezeColumnsTo", { column: columnLetters(column) }), frozenColumns, column + 1, columns)
          : null}
      </div>
    </>
  );
}

function LineRows({ engine, use }: { engine: SheetEngine; use: (id: string, params?: object) => void }) {
  const { t, plural } = useI18n();
  const { rows, columns } = menuCounts(engine.api.getActiveWorkbook()?.getActiveRange()?.getRange());
  return (
    <>
      <OpenRow
        icon={ArrowLineUpIcon}
        label={plural("sheets.menu.insertRowsAbove", rows)}
        acts
        onOpen={() => use(InsertRowBeforeCommand.id, { value: rows })}
      />
      <OpenRow
        icon={ArrowLineDownIcon}
        label={plural("sheets.menu.insertRowsBelow", rows)}
        acts
        onOpen={() => use(InsertRowAfterCommand.id, { value: rows })}
      />
      <OpenRow
        icon={ArrowLineLeftIcon}
        label={plural("sheets.menu.insertColumnsLeft", columns)}
        acts
        onOpen={() => use(InsertColBeforeCommand.id, { value: columns })}
      />
      <OpenRow
        icon={ArrowLineRightIcon}
        label={plural("sheets.menu.insertColumnsRight", columns)}
        acts
        onOpen={() => use(InsertColAfterCommand.id, { value: columns })}
      />
      <OpenRow
        icon={ArrowsHorizontalIcon}
        label={t("phoneScreens.sheets.fit")}
        acts
        onOpen={() => use(SetWorksheetColAutoWidthCommand.id)}
      />
      <OpenRow
        icon={TrashIcon}
        label={plural("sheets.menu.deleteRows", rows)}
        acts
        danger
        onOpen={() => use(RemoveRowCommand.id)}
      />
      <OpenRow
        icon={TrashIcon}
        label={plural("sheets.menu.deleteColumns", columns)}
        acts
        danger
        onOpen={() => use(RemoveColCommand.id)}
      />
    </>
  );
}

export function ToolsSheet({
  engine,
  selection,
  totals,
  tabs,
  locked,
  onAsk,
  onClose,
}: {
  engine: SheetEngine;
  selection: SpreadsheetSelection;
  totals: Totals | null;
  tabs: readonly SheetTab[];
  locked: boolean;
  onAsk: (() => void) | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { page, open, back, lead } = useSheetPages<Page>("all");
  const { api, univer } = engine;
  const place = tabs.findIndex((tab) => tab.id === selection.sheetId);
  const tab = tabs[place] ?? null;
  const target = { unitId, subUnitId: selection.sheetId };
  const run: Run = async (id, params) => {
    univer.__getInjector().get(IUniverInstanceService).focusUnit(unitId);
    try {
      return await api.executeCommand(id, params);
    } catch {
      return false;
    }
  };
  const sheets = () => api.getActiveWorkbook()?.getSheets() ?? [];
  const full = sheets().length >= maxWorkbookSheets;
  const orderOf = (id: string | undefined) => sheets().findIndex((sheet) => sheet.getSheetId() === id);
  const rename = async (typed: string) => {
    const name = SheetName.parse(typed);
    const taken = sheets().some(
      (sheet) =>
        sheet.getSheetId() !== selection.sheetId &&
        sheet.getSheetName().toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (taken || !(await run(SetWorksheetNameCommand.id, { ...target, name })))
      throw new Error("The tab was not renamed.");
  };
  const numbers = totals?.numbers ?? null;
  const facts = numbers
    ? [
        t("phoneScreens.sheets.sum", { value: numbers.sum }),
        t("phoneScreens.sheets.average", { value: numbers.average }),
        t("phoneScreens.sheets.least", { value: numbers.least }),
        t("phoneScreens.sheets.most", { value: numbers.most }),
      ].join(" · ")
    : undefined;

  return (
    <Sheet
      title={page === "all" ? selection.range : page === "tabs" && tab ? tab.name : t(pageTitles[page])}
      sub={page === "all" ? facts : undefined}
      lead={lead}
      onClose={onClose}
    >
      {(close) => {
        const use = (id: string, params?: object, failed: MessageKey = "common.somethingWrong") => {
          close();
          void run(id, params).then((done) => {
            if (done) return;
            feel("wrong");
            showToast({ text: t(failed) });
          });
        };
        const paint = (id: string, params?: object) => {
          void run(id, params);
          back();
        };
        switch (page) {
          case "all":
            return (
              <>
                {onAsk ? (
                  <OpenRow
                    icon={SparkleIcon}
                    label={t("sheets.askAbout", { range: selection.range })}
                    acts
                    onOpen={() => {
                      close();
                      onAsk();
                    }}
                  />
                ) : null}
                {locked ? (
                  <OpenRow icon={CopyIcon} label={t("sheets.menu.copy")} acts onOpen={() => use(SheetCopyCommand.id)} />
                ) : (
                  <>
                    <Tiles engine={engine} selection={selection} run={run} />
                    <OpenRow icon={TextAUnderlineIcon} label={t("sheets.textColor")} onOpen={() => open("text")} />
                    <OpenRow icon={PaintBucketIcon} label={t("sheets.fill")} onOpen={() => open("fill")} />
                    <OpenRow icon={GridFourIcon} label={t("sheets.borders")} onOpen={() => open("borders")} />
                    <OpenRow icon={SnowflakeIcon} label={t("sheets.freeze")} onOpen={() => open("freeze")} />
                    <OpenRow icon={RowsIcon} label={t("phoneScreens.sheets.lines")} onOpen={() => open("lines")} />
                    <OpenRow
                      icon={TabsIcon}
                      label={t("phoneScreens.sheets.tab")}
                      value={tab?.name}
                      onOpen={() => open("tabs")}
                    />
                    <div className="ph-sheet-next">
                      <OpenRow
                        icon={ScissorsIcon}
                        label={t("sheets.menu.cut")}
                        acts
                        onOpen={() => use(SheetCutCommand.id)}
                      />
                      <OpenRow
                        icon={CopyIcon}
                        label={t("sheets.menu.copy")}
                        acts
                        onOpen={() => use(SheetCopyCommand.id)}
                      />
                      <OpenRow
                        icon={ClipboardIcon}
                        label={t("sheets.menu.paste")}
                        acts
                        onOpen={() => use(SheetPasteCommand.id, undefined, "phoneScreens.sheets.notPasted")}
                      />
                      <OpenRow
                        icon={ClipboardTextIcon}
                        label={t("sheets.menu.pasteValues")}
                        acts
                        onOpen={() => use(SheetPasteValueCommand.id, undefined, "phoneScreens.sheets.notPasted")}
                      />
                      <OpenRow
                        icon={EraserIcon}
                        label={t("sheets.menu.clear")}
                        acts
                        onOpen={() => use(ClearSelectionContentCommand.id)}
                      />
                    </div>
                  </>
                )}
              </>
            );
          case "text":
            return (
              <Swatches
                colors={textSwatches}
                none={t("sheets.autoColor")}
                onPick={(value) => paint(SetTextColorCommand.id, { value })}
                onNone={() => paint(ResetTextColorCommand.id)}
              />
            );
          case "fill":
            return (
              <Swatches
                colors={fillSwatches}
                none={t("sheets.noFill")}
                onPick={(value) => paint(SetBackgroundColorCommand.id, { value })}
                onNone={() => paint(ResetBackgroundColorCommand.id)}
              />
            );
          case "borders":
            return borderChoices.map(({ type, label, Icon }) => (
              <OpenRow
                key={type}
                icon={Icon}
                label={t(label)}
                acts
                onOpen={() => {
                  api.getActiveWorkbook()?.getActiveRange()?.setBorder(type, BorderStyleTypes.THIN, borderColor);
                  back();
                }}
              />
            ));
          case "freeze":
            return <FreezeRows engine={engine} selection={selection} />;
          case "lines":
            return <LineRows engine={engine} use={use} />;
          case "tabs":
            return (
              <>
                <OpenRow icon={PencilSimpleIcon} label={t("sheets.menu.renameSheet")} onOpen={() => open("rename")} />
                <OpenRow
                  icon={PlusIcon}
                  label={t("phoneScreens.sheets.newTab")}
                  acts
                  disabled={full}
                  onOpen={() => use(InsertSheetCommand.id)}
                />
                <OpenRow
                  icon={CopyIcon}
                  label={t("sheets.menu.duplicateSheet")}
                  acts
                  disabled={full}
                  onOpen={() => use(CopySheetCommand.id, target)}
                />
                {place > 0 ? (
                  <OpenRow
                    icon={ArrowLeftIcon}
                    label={t("phoneScreens.sheets.moveLeft")}
                    acts
                    onOpen={() => use(SetWorksheetOrderCommand.id, { ...target, order: orderOf(tabs[place - 1]?.id) })}
                  />
                ) : null}
                {place >= 0 && place < tabs.length - 1 ? (
                  <OpenRow
                    icon={ArrowRightIcon}
                    label={t("phoneScreens.sheets.moveRight")}
                    acts
                    onOpen={() => use(SetWorksheetOrderCommand.id, { ...target, order: orderOf(tabs[place + 1]?.id) })}
                  />
                ) : null}
                {tabs.length > 1 ? (
                  <OpenRow icon={TrashIcon} label={t("sheets.menu.deleteSheet")} danger onOpen={() => open("remove")} />
                ) : null}
              </>
            );
          case "rename":
            return (
              <NameForm
                label={t("phoneScreens.sheets.tabName")}
                initial={tab?.name ?? ""}
                maxLength={maxSheetNameLength}
                submit={t("common.save")}
                failed={t("phoneScreens.sheets.tabNameWrong")}
                onDone={close}
                onSave={rename}
              />
            );
          case "remove":
            return (
              <>
                <p className="ph-copy">{t("sheets.menu.deleteSheetConfirm", { name: tab?.name ?? "" })}</p>
                <DeleteChoice
                  label={t("sheets.menu.deleteSheet")}
                  onDone={close}
                  onDelete={async () => {
                    if (!(await run(RemoveSheetCommand.id, target))) throw new Error("The tab was not deleted.");
                  }}
                />
              </>
            );
        }
      }}
    </Sheet>
  );
}
