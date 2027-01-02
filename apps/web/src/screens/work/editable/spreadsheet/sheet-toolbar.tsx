import {
  ArrowLeftIcon,
  ArrowLineRightIcon,
  ArrowRightIcon,
  ArrowUDownLeftIcon,
  ArrowsInLineHorizontalIcon,
  ArrowsOutLineHorizontalIcon,
  CaretDownIcon,
  CheckIcon,
  TextAUnderlineIcon,
  TextAlignLeftIcon,
  TextBIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
} from "@phosphor-icons/react";
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  GridFourIcon,
  PaintBucketIcon,
  SnowflakeIcon,
  SparkleIcon,
} from "../../../../components/icons.tsx";
import { BorderStyleTypes, WrapStrategy } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import { AddDecimalCommand, SubtractDecimalCommand } from "@univerjs/sheets-numfmt";
import {
  ResetBackgroundColorCommand,
  ResetTextColorCommand,
  SetBackgroundColorCommand,
  SetBoldCommand,
  SetHorizontalTextAlignCommand,
  SetItalicCommand,
  SetStrikeThroughCommand,
  SetTextColorCommand,
  SetTextWrapCommand,
} from "@univerjs/sheets";
import type { ReactNode } from "react";
import type { Locale } from "@polen/shared/i18n";
import { columnLetters } from "@polen/shared/spreadsheet";
import { useI18n } from "../../../../lib/i18n.tsx";
import { usePopover } from "../../shared/hooks.ts";
import { borderColor, fillSwatches, numberFormats, textSwatches } from "./sheet-formats.ts";
import { alignments, borderChoices, useActiveState, type SheetIcon } from "./sheet-tool-state.ts";

export type SpreadsheetSelection = { sheetId: string; sheetName: string; range: string };

function Tool({
  label,
  disabled,
  pressed,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className="sheet-tool"
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function ToolMenu({
  label,
  disabled,
  icon,
  menuClass,
  children,
}: {
  label: string;
  disabled: boolean;
  icon: ReactNode;
  menuClass: string;
  children: (close: () => void) => ReactNode;
}) {
  const menu = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={menu.ref}>
      <button
        className="sheet-tool"
        disabled={disabled}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={() => menu.setOpen((value) => !value)}
      >
        {icon}
        <CaretDownIcon size={9} className="sheet-caret" />
      </button>
      {menu.open ? (
        <div className={`pop ${menuClass}`} role="menu" aria-label={label}>
          {children(() => menu.setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

function MenuRow({
  Icon,
  label,
  checked,
  onClick,
}: {
  Icon?: SheetIcon;
  label: string;
  checked?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="menu-row"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      onClick={onClick}
    >
      {Icon ? <Icon size={16} className="menu-icon" /> : null}
      <span className="sheet-menu-label">{label}</span>
      {checked ? <CheckIcon size={14} className="sheet-menu-check" /> : null}
    </button>
  );
}

function Swatches({
  colors,
  resetLabel,
  onPick,
  onReset,
}: {
  colors: readonly string[];
  resetLabel: string;
  onPick: (color: string) => void;
  onReset: () => void;
}) {
  return (
    <>
      {colors.map((color) => (
        <button
          key={color}
          className="sheet-swatch"
          role="menuitem"
          aria-label={color}
          title={color}
          style={{ background: color }}
          onClick={() => onPick(color)}
        />
      ))}
      <button className="menu-row sheet-no-fill" role="menuitem" onClick={onReset}>
        {resetLabel}
      </button>
    </>
  );
}

export function SheetToolbar({
  api,
  selection,
  onAskAbout,
  locale,
  changedCount = null,
}: {
  api: FUniver | null;
  selection: SpreadsheetSelection | null;
  onAskAbout: (selection: SpreadsheetSelection) => void;
  locale: Locale;
  changedCount?: number | null;
}) {
  const { t, plural } = useI18n();
  const formats = numberFormats(locale);
  const active = useActiveState(api, selection);
  const disabled = api === null;
  const run = (id: string, params?: object) => {
    if (api) void api.executeCommand(id, params);
  };
  const activeRange = () => api?.getActiveWorkbook()?.getActiveRange() ?? null;
  const activeSheet = () => api?.getActiveWorkbook()?.getActiveSheet() ?? null;
  const AlignIcon = alignments.find((choice) => choice.value === active.align)?.Icon ?? TextAlignLeftIcon;
  const nextRow = active.row + 1;
  const nextColumn = active.column + 1;

  return (
    <div className="sheet-toolbar" role="toolbar" aria-label={t("sheets.tools")}>
      <Tool label={t("sheets.undo")} disabled={disabled} onClick={() => void api?.undo()}>
        <ArrowCounterClockwiseIcon size={15} weight="bold" />
      </Tool>
      <Tool label={t("sheets.redo")} disabled={disabled} onClick={() => void api?.redo()}>
        <ArrowClockwiseIcon size={15} weight="bold" />
      </Tool>
      <span className="sheet-divider" aria-hidden="true" />
      <Tool
        label={t("sheets.currency")}
        disabled={disabled}
        onClick={() => activeRange()?.setNumberFormat(formats.currency)}
      >
        {formats.currencySymbol}
      </Tool>
      <Tool
        label={t("sheets.percent")}
        disabled={disabled}
        onClick={() => activeRange()?.setNumberFormat(formats.percent)}
      >
        %
      </Tool>
      <Tool label={t("sheets.decimalsLess")} disabled={disabled} onClick={() => run(SubtractDecimalCommand.id)}>
        <span className="sheet-decimals">
          .0
          <ArrowLeftIcon size={10} />
        </span>
      </Tool>
      <Tool label={t("sheets.decimalsMore")} disabled={disabled} onClick={() => run(AddDecimalCommand.id)}>
        <span className="sheet-decimals">
          .00
          <ArrowRightIcon size={10} />
        </span>
      </Tool>
      <span className="sheet-divider" aria-hidden="true" />
      <Tool label={t("sheets.bold")} disabled={disabled} pressed={active.bold} onClick={() => run(SetBoldCommand.id)}>
        <TextBIcon size={15} weight="bold" />
      </Tool>
      <Tool
        label={t("sheets.italic")}
        disabled={disabled}
        pressed={active.italic}
        onClick={() => run(SetItalicCommand.id)}
      >
        <TextItalicIcon size={15} weight="bold" />
      </Tool>
      <Tool
        label={t("sheets.strikethrough")}
        disabled={disabled}
        pressed={active.strike}
        onClick={() => run(SetStrikeThroughCommand.id)}
      >
        <TextStrikethroughIcon size={15} weight="bold" />
      </Tool>
      <ToolMenu
        label={t("sheets.textColor")}
        disabled={disabled}
        icon={<TextAUnderlineIcon size={15} weight="bold" />}
        menuClass="sheet-swatches"
      >
        {(close) => (
          <Swatches
            colors={textSwatches}
            resetLabel={t("sheets.autoColor")}
            onPick={(color) => {
              close();
              run(SetTextColorCommand.id, { value: color });
            }}
            onReset={() => {
              close();
              run(ResetTextColorCommand.id);
            }}
          />
        )}
      </ToolMenu>
      <ToolMenu
        label={t("sheets.fill")}
        disabled={disabled}
        icon={<PaintBucketIcon size={15} weight="bold" />}
        menuClass="sheet-swatches"
      >
        {(close) => (
          <Swatches
            colors={fillSwatches}
            resetLabel={t("sheets.noFill")}
            onPick={(color) => {
              close();
              run(SetBackgroundColorCommand.id, { value: color });
            }}
            onReset={() => {
              close();
              run(ResetBackgroundColorCommand.id);
            }}
          />
        )}
      </ToolMenu>
      <span className="sheet-divider" aria-hidden="true" />
      <ToolMenu
        label={t("sheets.borders")}
        disabled={disabled}
        icon={<GridFourIcon size={15} weight="bold" />}
        menuClass="artifact-menu sheet-menu"
      >
        {(close) =>
          borderChoices.map((choice) => (
            <MenuRow
              key={choice.type}
              Icon={choice.Icon}
              label={t(choice.label)}
              onClick={() => {
                close();
                activeRange()?.setBorder(choice.type, BorderStyleTypes.THIN, borderColor);
              }}
            />
          ))
        }
      </ToolMenu>
      <Tool
        label={active.merged ? t("sheets.unmerge") : t("sheets.merge")}
        disabled={disabled}
        pressed={active.merged}
        onClick={() => {
          const range = activeRange();
          if (!range) return;
          if (range.isPartOfMerge()) range.breakApart();
          else range.merge();
        }}
      >
        {active.merged ? (
          <ArrowsOutLineHorizontalIcon size={15} weight="bold" />
        ) : (
          <ArrowsInLineHorizontalIcon size={15} weight="bold" />
        )}
      </Tool>
      <span className="sheet-divider" aria-hidden="true" />
      <ToolMenu
        label={t("sheets.align")}
        disabled={disabled}
        icon={<AlignIcon size={15} weight="bold" />}
        menuClass="artifact-menu sheet-menu"
      >
        {(close) =>
          alignments.map((choice) => (
            <MenuRow
              key={choice.value}
              Icon={choice.Icon}
              label={t(choice.label)}
              checked={active.align === choice.value}
              onClick={() => {
                close();
                run(SetHorizontalTextAlignCommand.id, { value: choice.value });
              }}
            />
          ))
        }
      </ToolMenu>
      <ToolMenu
        label={t("sheets.wrap")}
        disabled={disabled}
        icon={<ArrowUDownLeftIcon size={15} weight="bold" />}
        menuClass="artifact-menu sheet-menu"
      >
        {(close) => (
          <>
            <MenuRow
              Icon={ArrowLineRightIcon}
              label={t("sheets.wrapOverflow")}
              checked={!active.wrap}
              onClick={() => {
                close();
                run(SetTextWrapCommand.id, { value: WrapStrategy.OVERFLOW });
              }}
            />
            <MenuRow
              Icon={ArrowUDownLeftIcon}
              label={t("sheets.wrapOn")}
              checked={active.wrap}
              onClick={() => {
                close();
                run(SetTextWrapCommand.id, { value: WrapStrategy.WRAP });
              }}
            />
          </>
        )}
      </ToolMenu>
      <span className="sheet-divider" aria-hidden="true" />
      <ToolMenu
        label={t("sheets.freeze")}
        disabled={disabled}
        icon={<SnowflakeIcon size={15} weight="bold" />}
        menuClass="artifact-menu sheet-menu sheet-freeze-menu"
      >
        {(close) => {
          const rows = (count: number) => () => {
            close();
            activeSheet()?.setFrozenRows(count);
          };
          const columns = (count: number) => () => {
            close();
            activeSheet()?.setFrozenColumns(count);
          };
          return (
            <>
              <MenuRow label={t("sheets.freezeNoRows")} checked={active.frozenRows === 0} onClick={rows(0)} />
              <MenuRow label={t("sheets.freezeFirstRow")} checked={active.frozenRows === 1} onClick={rows(1)} />
              {nextRow > 1 ? (
                <MenuRow
                  label={t("sheets.freezeRowsTo", { row: nextRow })}
                  checked={active.frozenRows === nextRow}
                  onClick={rows(nextRow)}
                />
              ) : null}
              <div className="divider sheet-menu-divider" role="separator" />
              <MenuRow label={t("sheets.freezeNoColumns")} checked={active.frozenColumns === 0} onClick={columns(0)} />
              <MenuRow
                label={t("sheets.freezeFirstColumn")}
                checked={active.frozenColumns === 1}
                onClick={columns(1)}
              />
              {nextColumn > 1 ? (
                <MenuRow
                  label={t("sheets.freezeColumnsTo", { column: columnLetters(active.column) })}
                  checked={active.frozenColumns === nextColumn}
                  onClick={columns(nextColumn)}
                />
              ) : null}
            </>
          );
        }}
      </ToolMenu>
      {changedCount ? (
        <span className="sheet-changed" role="status">
          <span className="sheet-changed-dot" aria-hidden="true" />
          <span className="sheet-changed-text">{plural("work.panel.changedCells", changedCount)}</span>
        </span>
      ) : null}
      {selection ? (
        <button
          className="sheet-ask"
          onClick={() => onAskAbout(selection)}
          title={t("sheets.askAbout", { range: selection.range })}
          aria-label={t("sheets.askAbout", { range: selection.range })}
        >
          <SparkleIcon size={15} weight="bold" />
          <span className="sheet-ask-label">{t("sheets.askAbout", { range: selection.range })}</span>
          <span className="sheet-ask-range" aria-hidden="true">
            {selection.range}
          </span>
        </button>
      ) : null}
    </div>
  );
}
