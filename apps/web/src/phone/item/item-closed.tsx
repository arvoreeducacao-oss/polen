import { FileDashedIcon, LockSimpleIcon } from "../../components/icons.tsx";
import { useEffect } from "react";
import { Link } from "react-router";
import type { DriveRole } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { requestRoleLabel, useAskForAccess } from "../../screens/drive/item-screen.tsx";
import { homePath } from "../drive/paths.ts";
import { MenuRow } from "../menu-row.tsx";
import { PhoneRoom } from "../room.tsx";
import { PhoneBlank } from "../states.tsx";
import { feel } from "../touch.ts";

const roles: readonly DriveRole[] = ["viewer", "commenter", "editor"];
const lookAgainMs = 10_000;

export function ItemClosed({ itemId, onLook }: { itemId: string; onLook: () => void }) {
  const { t } = useI18n();
  const { role, setRole, state, ask } = useAskForAccess(itemId, onLook);
  const sent = state === "sent";
  useEffect(() => {
    if (!sent) return;
    const timer = window.setInterval(onLook, lookAgainMs);
    return () => window.clearInterval(timer);
  }, [sent, onLook]);
  if (state === "missing")
    return (
      <PhoneRoom parent={homePath}>
        <PhoneBlank icon={<FileDashedIcon size={30} weight="bold" />} title={t("drive.request.missing")}>
          <Link className="ph-bt" to={homePath} replace onClick={() => feel("tap")}>
            {t("drive.backToMine")}
          </Link>
        </PhoneBlank>
      </PhoneRoom>
    );
  return (
    <PhoneRoom parent={homePath}>
      <PhoneBlank icon={<LockSimpleIcon size={30} weight="fill" />} title={t("drive.request.title")}>
        {sent ? (
          <p role="status">{t("drive.request.sent")}</p>
        ) : (
          <>
            <p>{t("drive.request.help")}</p>
            <div className="ph-group ph-ask-role">
              <MenuRow
                label={t("drive.request.role")}
                value={t(requestRoleLabel[role])}
                menu={t("drive.request.role")}
                disabled={state === "busy"}
                entries={roles.map((option) => ({
                  id: option,
                  label: t(requestRoleLabel[option]),
                  chosen: option === role,
                  onSelect: () => setRole(option),
                }))}
              />
            </div>
            {state === "failed" ? (
              <p className="ph-error" role="alert">
                {t("drive.request.failed")}
              </p>
            ) : null}
            <button
              type="button"
              className="ph-bt go"
              disabled={state === "busy"}
              onClick={() => {
                feel("tap");
                void ask();
              }}
            >
              {t("drive.request.ask")}
            </button>
          </>
        )}
      </PhoneBlank>
    </PhoneRoom>
  );
}
