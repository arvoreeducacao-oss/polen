import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { Conversation } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { Highlighted } from "../../screens/search/search-result.tsx";
import { heldRowOf, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { feel } from "../touch.ts";

export function ArchivedRow({
  chat,
  words,
  onBack,
  onHold,
}: {
  chat: Conversation;
  words: readonly string[];
  onBack: () => Promise<void>;
  onHold: (row: HeldRow, lifted: ReactNode) => void;
}) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
    new Date(chat.archivedAt ?? chat.updatedAt),
  );
  const text = (
    <>
      <span className="ph-chat-title ph-cut">
        <Highlighted text={chat.title || t("chat.untitled")} words={words} />
      </span>
      <span className="ph-chat-line">
        <span className="ph-cut">{t("data.archivedOn", { date })}</span>
      </span>
    </>
  );
  const touch = useRowTouch({ onHold: (row) => onHold(heldRowOf(row), text) });
  return (
    <li className="ph-chat ph-chat-ended" {...touch}>
      <Link className="ph-chat-link" to={`/c/${chat.id}`} draggable={false} onClick={() => feel("tap")}>
        {text}
      </Link>
      <button
        type="button"
        className="ph-chat-end"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onBack().finally(() => setBusy(false));
        }}
      >
        {t("chat.unarchive")}
      </button>
    </li>
  );
}
