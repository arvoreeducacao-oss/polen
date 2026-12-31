import { useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { NotifyLine } from "../chats/notify-line.tsx";
import type { ConnectNeed } from "../connect-first.tsx";
import type { NeedsYouItem } from "../needs-you.ts";
import { MenuGroup, MenuRow, SeeAll } from "./menu-parts.tsx";
import "../agent/agent.css";

export const needsAtFirst = 3;

const waits = <span className="ph-dot need" aria-hidden="true" />;

export function MenuNeeds({ items, connect }: { items: readonly NeedsYouItem[]; connect: ConnectNeed | null }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const count = items.length + (connect ? 1 : 0);
  if (count === 0) return null;
  const shown = all ? items : items.slice(0, needsAtFirst);
  return (
    <MenuGroup id="needs" title={t("phoneScreens.needs.title")} count={count}>
      <ul>
        {connect ? (
          <MenuRow
            to={connect.path}
            strong
            lead={waits}
            title={t(connect.again ? "phoneScreens.needs.connectAgain" : "phoneScreens.needs.connect")}
          />
        ) : null}
        {shown.map((item) => (
          <MenuRow
            key={item.id}
            to={item.to}
            strong
            lead={waits}
            title={item.title}
            end={item.line ? <span className="ph-under-end ph-cut">{item.line}</span> : null}
          />
        ))}
      </ul>
      {shown.length < items.length ? <SeeAll onOpen={() => setAll(true)} /> : null}
      {items.length > 0 ? <NotifyLine /> : null}
    </MenuGroup>
  );
}
