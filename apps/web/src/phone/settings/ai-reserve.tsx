import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { useCallback, useState } from "react";
import type { Connection } from "@polen/shared";
import { ProviderLogo } from "../../components/brand.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { usePreferences, useSavePreferences } from "../../lib/queries.ts";
import { moveItem, useConnectionOrder } from "../../screens/personalize/ai/connection-order.ts";
import { connectionName } from "../connection-name.ts";
import { OpenRow, SwitchRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { SettingsPart } from "./settings-part.tsx";

function OrderSheet({ connections, help, onClose }: { connections: Connection[]; help: string; onClose: () => void }) {
  const { t } = useI18n();
  const { list, commit, failed } = useConnectionOrder(connections);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= list.length) return;
    feel("pick");
    commit(moveItem(list, from, to));
  };
  return (
    <Sheet title={t("usage.fallbackOrder")} sub={help} onClose={onClose}>
      <ol className="ph-order" aria-label={t("usage.fallbackOrder")}>
        {list.map((connection, index) => (
          <li key={connection.id} className="ph-item ph-item-slim">
            <span className="ph-faint num" aria-hidden="true">
              {index + 1}
            </span>
            <span className="ph-tile" aria-hidden="true">
              <ProviderLogo provider={connection.provider} size={20} />
            </span>
            <span className="ph-grow ph-item-title ph-cut">{connectionName(t, connection)}</span>
            <button
              type="button"
              className="ph-hit"
              aria-label={t("phoneScreens.settings.moveUp", { name: connectionName(t, connection) })}
              aria-disabled={index === 0}
              onClick={() => move(index, index - 1)}
            >
              <CaretUpIcon size={20} weight="bold" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ph-hit"
              aria-label={t("phoneScreens.settings.moveDown", { name: connectionName(t, connection) })}
              aria-disabled={index === list.length - 1}
              onClick={() => move(index, index + 1)}
            >
              <CaretDownIcon size={20} weight="bold" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      {failed ? (
        <p className="ph-error" role="alert">
          {t("prefs.saveFailed")}
        </p>
      ) : null}
    </Sheet>
  );
}

export function ReservePart({ connections }: { connections: Connection[] }) {
  const { t } = useI18n();
  const preferences = usePreferences();
  const save = useSavePreferences();
  const [ordering, setOrdering] = useState(false);
  const stop = useCallback(() => setOrdering(false), []);
  const kept = preferences.data?.autoSwitch ?? false;
  const on = save.isPending ? (save.variables.autoSwitch ?? kept) : kept;
  const help = t(on ? "usage.fallbackHelp" : "usage.fallbackHelpOff");
  return (
    <SettingsPart title={t("usage.fallbackTitle")} help={help}>
      <div className="ph-group">
        <SwitchRow
          label={t("usage.switchOnItsOwn")}
          line={save.isError ? t("prefs.saveFailed") : null}
          on={on}
          disabled={!preferences.data || save.isPending}
          onChange={() => save.mutate({ autoSwitch: !kept }, { onError: () => feel("wrong") })}
        />
        <OpenRow
          label={t("usage.fallbackOrder")}
          line={connections.map(({ label }) => label).join(", ")}
          disabled={connections.length < 2}
          onOpen={() => setOrdering(true)}
        />
      </div>
      {ordering ? <OrderSheet connections={connections} help={help} onClose={stop} /> : null}
    </SettingsPart>
  );
}
