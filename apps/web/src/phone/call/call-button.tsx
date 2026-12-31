import { PhoneIcon } from "@phosphor-icons/react";
import { useI18n } from "../../lib/i18n.tsx";
import { useCallNow, useCanCall, useOpenCall } from "./use-call.ts";

export function CallButton({ hero = false }: { hero?: boolean }) {
  const { t } = useI18n();
  const can = useCanCall();
  const { kind } = useCallNow();
  const open = useOpenCall();
  if (!can) return null;
  const goesOn = kind === "live" || kind === "calling";
  return (
    <button
      type="button"
      className={hero ? "ph-bt round" : "ph-hit"}
      aria-label={t(goesOn ? "phoneScreens.call.back" : "phoneScreens.call.placeAgent")}
      onClick={open}
      data-el="agent-call"
    >
      {hero ? (
        <PhoneIcon size={22} weight="fill" aria-hidden="true" />
      ) : (
        <span className="ph-round">
          <PhoneIcon size={20} weight="fill" aria-hidden="true" />
        </span>
      )}
    </button>
  );
}
