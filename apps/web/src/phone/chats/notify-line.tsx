import { useI18n } from "../../lib/i18n.tsx";
import { useNotifyOffer, type NotifyOffer } from "../../screens/approvals/waiting-notice.tsx";
import { feel } from "../touch.ts";

export function NotifyLineView({
  offer,
  onTurnOn,
  onNotNow,
}: {
  offer: NotifyOffer;
  onTurnOn: () => void;
  onNotNow: () => void;
}) {
  const { t } = useI18n();
  if (offer === null) return null;
  const failed = offer === "failed";
  const working = offer === "working";
  return (
    <div className="ph-hero" data-el="notify-offer">
      <p className="ph-hero-line" role={failed ? "alert" : undefined}>
        {t(
          failed
            ? "approvals.push.failed"
            : offer === "blocked"
              ? "approvals.notice.blocked"
              : "approvals.notice.offer",
        )}
      </p>
      <div className="ph-hero-go">
        <button
          type="button"
          className="ph-bt wide"
          disabled={working}
          onClick={() => {
            feel("tap");
            onNotNow();
          }}
        >
          {t("approvals.notice.notNow")}
        </button>
        {offer === "blocked" ? null : (
          <button
            type="button"
            className="ph-bt wide"
            disabled={working}
            aria-busy={working}
            onClick={() => {
              feel("tap");
              onTurnOn();
            }}
          >
            {t("approvals.notice.turnOn")}
          </button>
        )}
      </div>
    </div>
  );
}

export function NotifyLine() {
  const { offer, turnOn, dismiss } = useNotifyOffer();
  return <NotifyLineView offer={offer} onTurnOn={turnOn} onNotNow={dismiss} />;
}
