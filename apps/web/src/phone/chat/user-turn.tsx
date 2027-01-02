import { CopyIcon, PencilSimpleIcon } from "../../components/icons.tsx";
import { useState, type FormEvent, type ReactNode } from "react";
import type { Message, MessageVersions } from "@polen/shared";
import { UserMessage } from "../../components/message-view.tsx";
import { VersionNav } from "../../components/message-versions.tsx";
import { formatMessageTime, useI18n } from "../../lib/i18n.tsx";
import { plainHiddenText } from "../../screens/personalize/vault/hidden-text.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";

function writtenText(message: Message): string {
  return message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
}

function EditForm({
  initial,
  onSave,
  onDone,
}: {
  initial: string;
  onSave: (text: string) => Promise<void>;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(initial);
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || state === "sending") return;
    setState("sending");
    try {
      await onSave(text);
      feel("done");
      onDone();
    } catch {
      feel("wrong");
      setState("failed");
    }
  };
  return (
    <form onSubmit={(event) => void save(event)}>
      <textarea
        className="ph-field ph-field-tall"
        data-first-focus
        rows={5}
        aria-label={t("chat.edit")}
        aria-invalid={state === "failed" || undefined}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {state === "failed" ? (
        <p className="ph-error" role="alert">
          {t("chat.editFailed")}
        </p>
      ) : null}
      <button className="ph-bt go full" disabled={!text.trim() || state === "sending"}>
        {t("chat.editSend")}
      </button>
    </form>
  );
}

export function UserTurn({
  message,
  onEdit,
  versions,
  onSelectVersion,
  busy = false,
  children,
}: {
  message: Message;
  onEdit?: (text: string) => Promise<void>;
  versions?: MessageVersions;
  onSelectVersion?: (index: number) => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const [held, setHeld] = useState<HeldRow | null>(null);
  const [editing, setEditing] = useState(false);
  const touch = useRowTouch({ onHold: (row) => setHeld(heldRowOf(row)) });
  const text = writtenText(message);
  const copy = () => {
    void navigator.clipboard.writeText(plainHiddenText(text, t("vault.hidden.chip"))).then(
      () => {
        feel("done");
        showToast({ text: t("common.copied") });
      },
      () => feel("wrong"),
    );
  };
  return (
    <div className="ph-said">
      <div className="ph-said-hold" {...touch}>
        <UserMessage message={message} showTime={false} />
      </div>
      {versions && onSelectVersion ? (
        <VersionNav versions={versions} onSelect={onSelectVersion} disabled={busy} />
      ) : null}
      {children}
      {held ? (
        <ItemMenu
          label={t("phoneScreens.chat.yourMessage")}
          note={formatMessageTime(locale, message.createdAt)}
          className="ph-said-layer"
          row={held}
          lifted={
            <div className="ph-thread">
              <UserMessage message={message} showTime={false} />
            </div>
          }
          entries={[
            { id: "copy", icon: CopyIcon, label: t("chat.copy"), disabled: !text.trim(), onSelect: copy },
            ...(onEdit
              ? [
                  {
                    id: "edit",
                    icon: PencilSimpleIcon,
                    label: t("chat.edit"),
                    disabled: busy,
                    onSelect: () => setEditing(true),
                  },
                ]
              : []),
          ]}
          onClose={() => setHeld(null)}
        />
      ) : null}
      {editing && onEdit ? (
        <Sheet title={t("chat.edit")} onClose={() => setEditing(false)}>
          {(close) => <EditForm initial={text} onSave={onEdit} onDone={close} />}
        </Sheet>
      ) : null}
    </div>
  );
}
