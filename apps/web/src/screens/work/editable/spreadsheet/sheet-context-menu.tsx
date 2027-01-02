import { ArrowLineDownIcon, ArrowLineLeftIcon, ArrowLineRightIcon, ArrowLineUpIcon } from "@phosphor-icons/react";
import {
  ClipboardIcon,
  ClipboardTextIcon,
  CopyIcon,
  EraserIcon,
  PencilSimpleIcon,
  ScissorsIcon,
  TrashIcon,
} from "../../../../components/icons.tsx";
import type { FUniver } from "@univerjs/core/facade";
import {
  ClearSelectionContentCommand,
  CopySheetCommand,
  InsertColAfterCommand,
  InsertColBeforeCommand,
  InsertRowAfterCommand,
  InsertRowBeforeCommand,
  RemoveColCommand,
  RemoveRowCommand,
  RemoveSheetCommand,
} from "@univerjs/sheets";
import {
  RenameSheetOperation,
  SheetCopyCommand,
  SheetCutCommand,
  SheetPasteCommand,
  SheetPasteValueCommand,
} from "@univerjs/sheets-ui";
import { useEffect, useState, type RefObject } from "react";
import { MenuConfirm, MenuRow as Row, PointerMenu, type MenuPoint } from "../../../../components/pointer-menu.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import { shortcutText } from "../../../../lib/keyboard.ts";
import { menuCounts } from "./sheet-menu-labels.ts";

type MenuTarget = (MenuPoint & { kind: "cell" }) | (MenuPoint & { kind: "tab"; sheetId: string; name: string });

const unitId = "polen-workbook";
const tabSelector = '[data-u-comp="slide-tab-item"]';

function targetOf(event: MouseEvent, api: FUniver): MenuTarget | null {
  if (!(event.target instanceof Element)) return null;
  const point = { x: event.clientX, y: event.clientY };
  const tab = event.target.closest<HTMLElement>(tabSelector);
  const sheetId = tab?.dataset.id;
  if (sheetId) {
    const name = api.getActiveWorkbook()?.getSheetBySheetId(sheetId)?.getSheetName() ?? "";
    return { ...point, kind: "tab", sheetId, name };
  }
  if (event.target instanceof HTMLCanvasElement && !event.target.closest('[data-u-comp="formula-bar"]')) {
    return { ...point, kind: "cell" };
  }
  return null;
}

export function SheetContextMenu({
  api,
  host,
  readOnly,
}: {
  api: FUniver | null;
  host: RefObject<HTMLDivElement | null>;
  readOnly: boolean;
}) {
  const { t, plural } = useI18n();
  const [target, setTarget] = useState<MenuTarget | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const node = host.current;
    if (!node || !api || readOnly) return;
    const onContextMenu = (event: MouseEvent) => {
      const picked = targetOf(event, api);
      if (!picked) return;
      event.preventDefault();
      event.stopPropagation();
      setConfirming(false);
      setTarget(picked);
    };
    node.addEventListener("contextmenu", onContextMenu, true);
    return () => node.removeEventListener("contextmenu", onContextMenu, true);
  }, [api, host, readOnly]);

  if (!target || !api) return null;
  const close = () => setTarget(null);
  const run = (id: string, params?: object) => {
    close();
    void api.executeCommand(id, params);
  };

  if (target.kind === "tab") {
    const sheets = api.getActiveWorkbook()?.getSheets().length ?? 0;
    const params = { unitId, subUnitId: target.sheetId };
    return (
      <PointerMenu
        point={target}
        label={t("sheets.menu.tab")}
        side="top"
        className="sheet-context-menu"
        onClose={close}
      >
        {confirming ? (
          <MenuConfirm
            text={t("sheets.menu.deleteSheetConfirm", { name: target.name })}
            cancel={t("common.cancel")}
            confirm={t("sheets.menu.deleteSheet")}
            onCancel={close}
            onConfirm={() => run(RemoveSheetCommand.id, params)}
          />
        ) : (
          <>
            <Row
              Icon={PencilSimpleIcon}
              label={t("sheets.menu.renameSheet")}
              onClick={() => run(RenameSheetOperation.id, { subUnitId: target.sheetId })}
            />
            <Row
              Icon={CopyIcon}
              label={t("sheets.menu.duplicateSheet")}
              onClick={() => run(CopySheetCommand.id, params)}
            />
            <div className="divider sheet-menu-divider" role="separator" />
            <Row
              Icon={TrashIcon}
              label={t("sheets.menu.deleteSheet")}
              danger
              disabled={sheets <= 1}
              onClick={() => setConfirming(true)}
            />
          </>
        )}
      </PointerMenu>
    );
  }

  const range = api.getActiveWorkbook()?.getActiveRange()?.getRange();
  const counts = menuCounts(range);
  return (
    <PointerMenu
      point={target}
      label={t("sheets.menu.cell")}
      side="bottom"
      className="sheet-context-menu"
      onClose={close}
    >
      <Row
        Icon={ScissorsIcon}
        label={t("sheets.menu.cut")}
        hint={shortcutText("Mod+X")}
        onClick={() => run(SheetCutCommand.id)}
      />
      <Row
        Icon={CopyIcon}
        label={t("sheets.menu.copy")}
        hint={shortcutText("Mod+C")}
        onClick={() => run(SheetCopyCommand.id)}
      />
      <Row
        Icon={ClipboardIcon}
        label={t("sheets.menu.paste")}
        hint={shortcutText("Mod+V")}
        onClick={() => run(SheetPasteCommand.id)}
      />
      <Row
        Icon={ClipboardTextIcon}
        label={t("sheets.menu.pasteValues")}
        hint={shortcutText("Mod+Shift+V")}
        onClick={() => run(SheetPasteValueCommand.id)}
      />
      <div className="divider sheet-menu-divider" role="separator" />
      <Row
        Icon={ArrowLineUpIcon}
        label={plural("sheets.menu.insertRowsAbove", counts.rows)}
        onClick={() => run(InsertRowBeforeCommand.id, { value: counts.rows })}
      />
      <Row
        Icon={ArrowLineDownIcon}
        label={plural("sheets.menu.insertRowsBelow", counts.rows)}
        onClick={() => run(InsertRowAfterCommand.id, { value: counts.rows })}
      />
      <Row
        Icon={ArrowLineLeftIcon}
        label={plural("sheets.menu.insertColumnsLeft", counts.columns)}
        onClick={() => run(InsertColBeforeCommand.id, { value: counts.columns })}
      />
      <Row
        Icon={ArrowLineRightIcon}
        label={plural("sheets.menu.insertColumnsRight", counts.columns)}
        onClick={() => run(InsertColAfterCommand.id, { value: counts.columns })}
      />
      <div className="divider sheet-menu-divider" role="separator" />
      <Row
        Icon={TrashIcon}
        label={plural("sheets.menu.deleteRows", counts.rows)}
        onClick={() => run(RemoveRowCommand.id)}
      />
      <Row
        Icon={TrashIcon}
        label={plural("sheets.menu.deleteColumns", counts.columns)}
        onClick={() => run(RemoveColCommand.id)}
      />
      <div className="divider sheet-menu-divider" role="separator" />
      <Row
        Icon={EraserIcon}
        label={t("sheets.menu.clear")}
        hint="Delete"
        onClick={() => run(ClearSelectionContentCommand.id)}
      />
    </PointerMenu>
  );
}
