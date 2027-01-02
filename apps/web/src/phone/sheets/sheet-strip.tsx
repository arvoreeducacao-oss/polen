import { ArrowDownIcon, ArrowRightIcon, XIcon, type Icon } from "@phosphor-icons/react";
import { SlidersHorizontalIcon } from "../../components/icons.tsx";
import { useLayoutEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { feel } from "../touch.ts";
import type { Totals } from "./cell-entry.ts";
import { addressOf } from "./place.ts";
import type { CellDraft, Draft } from "./use-cell-draft.ts";
import type { Chosen } from "./use-chosen.ts";

const signs = ["=", "+", "-", "*", "/", "(", ")", ":", ",", ".", "%"];
const tallestField = 118;

function draftAddress({ place: { row, column } }: Draft): string {
  return addressOf({ startRow: row, endRow: row, startColumn: column, endColumn: column });
}

function useTotalsText(): (totals: Totals) => string {
  const { t, plural } = useI18n();
  return ({ filled, numbers }) =>
    numbers
      ? `${t("phoneScreens.sheets.sum", { value: numbers.sum })} · ${t("phoneScreens.sheets.average", { value: numbers.average })}`
      : plural("phoneScreens.sheets.filled", filled);
}

function StripButton({
  icon: ButtonIcon,
  label,
  disabled = false,
  onUse,
}: {
  icon: Icon;
  label: string;
  disabled?: boolean;
  onUse: () => void;
}) {
  return (
    <button
      type="button"
      className="ph-strip-key ph-strip-act"
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        feel("tap");
        onUse();
      }}
    >
      <ButtonIcon size={20} weight="bold" aria-hidden="true" />
    </button>
  );
}

function CellField({ cell, chosen, address }: { cell: CellDraft; chosen: Chosen | null; address: string }) {
  const { t } = useI18n();
  const { field, draft } = cell;
  const text = draft?.text ?? chosen?.entry?.text ?? "";
  const keyboard = draft?.keyboard ?? chosen?.entry?.keyboard ?? "letters";
  const editing = draft !== null;
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    node.style.height = "";
    if (editing) node.style.height = `${Math.min(node.scrollHeight, tallestField)}px`;
    else node.scrollTop = 0;
  }, [field, editing, text]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") return cell.discard();
    const by =
      event.key === "Enter" && !event.shiftKey
        ? { rows: 1, columns: 0 }
        : event.key === "Tab" && !event.shiftKey
          ? { rows: 0, columns: 1 }
          : null;
    if (!by) return;
    event.preventDefault();
    cell.step(by);
  };
  return (
    <textarea
      ref={field}
      className="ph-strip-field"
      rows={1}
      aria-label={t("phoneScreens.sheets.cell", { cell: address })}
      placeholder={t("phoneScreens.sheets.write")}
      inputMode={keyboard === "numbers" ? "decimal" : "text"}
      enterKeyHint="next"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      value={text}
      onChange={(event) => cell.type(event.target.value)}
      onFocus={() => {
        if (!cell.holdsFocus() && !draft && chosen?.entry) cell.begin(chosen.place, chosen.entry);
      }}
      onBlur={() => cell.leave()}
      onKeyDown={onKeyDown}
    />
  );
}

function WholeText({ text }: { text: string }) {
  const { t } = useI18n();
  const [whole, setWhole] = useState(false);
  if (!text) return <span className="ph-strip-text empty">{t("phoneScreens.sheets.empty")}</span>;
  return (
    <button
      type="button"
      className={whole ? "ph-strip-text whole" : "ph-strip-text"}
      aria-expanded={whole}
      onClick={() => {
        feel("tap");
        setWhole((on) => !on);
      }}
    >
      {text}
    </button>
  );
}

function KeyRow({ cell, draft }: { cell: CellDraft; draft: Draft }) {
  const { t } = useI18n();
  const letters = draft.keyboard === "letters";
  return (
    <div className="ph-strip-keys" role="toolbar" aria-label={t("phoneScreens.sheets.keys")}>
      <div className="ph-strip-signs">
        <button
          type="button"
          className="ph-strip-key ph-strip-turn"
          aria-label={t(letters ? "phoneScreens.sheets.numbers" : "phoneScreens.sheets.letters")}
          onClick={() => {
            feel("tap");
            cell.turnKeyboard();
          }}
        >
          {letters ? "123" : "ABC"}
        </button>
        {signs.map((sign) => (
          <button
            key={sign}
            type="button"
            className="ph-strip-key"
            onClick={() => {
              feel("tap");
              cell.press(sign);
            }}
          >
            {sign}
          </button>
        ))}
      </div>
      <StripButton
        icon={ArrowRightIcon}
        label={t("phoneScreens.sheets.nextColumn")}
        onUse={() => cell.step({ rows: 0, columns: 1 })}
      />
      <StripButton
        icon={ArrowDownIcon}
        label={t("phoneScreens.sheets.nextRow")}
        onUse={() => cell.step({ rows: 1, columns: 0 })}
      />
    </div>
  );
}

export function SheetStrip({
  strip,
  cell,
  chosen,
  locked,
  changedCount,
  onTools,
}: {
  strip: RefObject<HTMLDivElement | null>;
  cell: CellDraft;
  chosen: Chosen | null;
  locked: boolean;
  changedCount: number | null;
  onTools: () => void;
}) {
  const { t, plural } = useI18n();
  const totalsText = useTotalsText();
  const { draft } = cell;
  if (!draft && !chosen) return null;
  const address = draft ? draftAddress(draft) : chosen?.address;
  const entry = chosen?.entry ?? null;
  const totals = chosen?.totals ?? null;
  return (
    <div className="ph-strip-place" ref={strip}>
      {changedCount && !draft ? (
        <p className="ph-strip-changed ph-glass" role="status">
          {plural("work.panel.changedCells", changedCount)}
        </p>
      ) : null}
      <div
        className={draft ? "ph-sheet-strip ph-glass writing" : "ph-sheet-strip ph-glass"}
        onPointerDown={(event) => {
          if (draft && event.target instanceof Element && event.target.closest("button")) event.preventDefault();
        }}
        onMouseDown={(event) => {
          if (draft && event.target instanceof Element && event.target.closest("button")) event.preventDefault();
        }}
      >
        <div className="ph-strip-line">
          {draft ? <StripButton icon={XIcon} label={t("phoneScreens.sheets.discard")} onUse={cell.discard} /> : null}
          <span className="ph-strip-spot num">{address}</span>
          {draft || (entry && !locked) ? (
            <CellField cell={cell} chosen={chosen} address={address ?? ""} />
          ) : entry ? (
            <WholeText key={address} text={entry.text} />
          ) : (
            <span className="ph-strip-text num" role="status">
              {totals ? totalsText(totals) : null}
            </span>
          )}
          {!draft && entry?.isFormula ? <span className="ph-strip-value num">{entry.shown}</span> : null}
          {draft ? null : (
            <StripButton icon={SlidersHorizontalIcon} label={t("phoneScreens.sheets.tools")} onUse={onTools} />
          )}
        </div>
        {draft ? <KeyRow cell={cell} draft={draft} /> : null}
      </div>
    </div>
  );
}
