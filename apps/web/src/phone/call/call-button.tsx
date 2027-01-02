import { PhoneIcon } from "../../components/icons.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useCallNow, useCanCall, useOpenCall } from "./use-call.ts";

export function CallButton() {
  const { t } = useI18n();
  const can = useCanCall();
  const { kind } = useCallNow();
  const open = useOpenCall();
  if (!can) return null;
  const goesOn = kind === "live" || kind === "calling";
  return (
    <button
      type="button"
      className="ph-round-glass ph-glass"
      aria-label={t(goesOn ? "phoneScreens.call.back" : "phoneScreens.call.placeAgent")}
      onClick={open}
      data-el="agent-call"
    >
      <PhoneIcon size={22} weight="fill" aria-hidden="true" />
    </button>
  );
}
