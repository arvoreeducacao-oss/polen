import { CaretDownIcon } from "@phosphor-icons/react";
import { ChatCircleIcon, CodeIcon, CursorIcon } from "../../components/icons.tsx";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useLayout } from "../../lib/layout.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";

export function PolenMenuButton() {
  const { t } = useI18n();
  const { drawerOpen, openDrawer } = useLayout();
  if (usePhoneScreens()) return null;
  return (
    <>
      <button
        type="button"
        className="screens-home"
        aria-label={t("drive.screens.polenMenu")}
        aria-haspopup="true"
        aria-expanded={drawerOpen}
        onClick={openDrawer}
      >
        <RastroSeal />
        <CaretDownIcon size={12} weight="bold" aria-hidden="true" />
      </button>
      <span className="screens-vsep" aria-hidden="true" />
    </>
  );
}

const skeletonCards = [0, 1, 2];
const skeletonLayers = ["78%", "70%", "74%", "66%", "72%", "64%"];

export function ScreensSkeletonBody() {
  const { t } = useI18n();
  return (
    <div className="screens-skeleton" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      <div className="screens-sk-layers" aria-hidden="true">
        <div className="screens-sk-band screens-sk-tabs">
          <span className="skeleton screens-sk-pill" style={{ width: 76 }} />
          <span className="skeleton screens-sk-pill" style={{ width: 92 }} />
          <span className="sp" />
          <span className="skeleton screens-sk-square" />
        </div>
        <div className="screens-sk-band">
          <div className="screens-sk-title">
            <span className="skeleton" style={{ width: 58, height: 10 }} />
            <span className="skeleton screens-sk-dot" />
          </div>
          <span className="skeleton screens-sk-row-fill" />
        </div>
        <div className="screens-sk-section">
          <div className="screens-sk-title">
            <span className="skeleton" style={{ width: 66, height: 10 }} />
            <span className="skeleton" style={{ width: 10, height: 10 }} />
          </div>
          <div className="screens-sk-find">
            <span className="skeleton screens-sk-row-fill" />
            <span className="skeleton screens-sk-square" />
          </div>
          <span className="skeleton screens-sk-layer" style={{ width: "54%", marginLeft: 4 }} />
          {skeletonLayers.map((width, index) => (
            <span key={index} className="skeleton screens-sk-layer" style={{ width, marginLeft: 26 }} />
          ))}
        </div>
      </div>
      <div className="screens-sk-canvas" aria-hidden="true">
        <span className="skeleton" style={{ width: 130, height: 10 }} />
        <div className="screens-sk-cards">
          {skeletonCards.map((card) => (
            <div key={card} className="screens-sk-card">
              <span className="skeleton" style={{ width: 120, height: 8 }} />
              <div className="screens-sk-screen">
                <span className="skeleton" style={{ width: 24, height: 24, borderRadius: 8 }} />
                <span className="skeleton" style={{ width: 66, height: 6 }} />
                <span className="skeleton" style={{ width: 98, height: 12 }} />
              </div>
            </div>
          ))}
        </div>
        <div className="screens-sk-tools">
          <span className="screens-sk-tool on">
            <CursorIcon size={17} />
          </span>
          <span className="screens-sk-tool">
            <ChatCircleIcon size={17} />
          </span>
          <span className="screens-sk-tool-sep" />
          <span className="screens-sk-tool">
            <CodeIcon size={17} />
          </span>
        </div>
      </div>
      <div className="screens-sk-details" aria-hidden="true">
        <div className="screens-sk-band screens-sk-head">
          <span className="skeleton screens-sk-avatar" />
          <span className="sp" />
          <span className="skeleton screens-sk-square" />
        </div>
        <div className="screens-sk-band screens-sk-tabs">
          <span className="skeleton screens-sk-pill" style={{ width: 84 }} />
          <span className="skeleton screens-sk-pill" style={{ width: 80 }} />
          <span className="skeleton screens-sk-pill" style={{ width: 36 }} />
          <span className="sp" />
          <span className="skeleton" style={{ width: 40, height: 10 }} />
        </div>
        <div className="screens-sk-section screens-sk-facts">
          <span className="skeleton" style={{ width: "92%", height: 12 }} />
          <span className="skeleton" style={{ width: "58%", height: 12 }} />
          <span className="skeleton" style={{ width: 54, height: 9, marginTop: 4 }} />
          <span className="skeleton" style={{ width: 96, height: 10 }} />
          <span className="skeleton" style={{ width: "62%", height: 10 }} />
          <span className="skeleton screens-sk-button" style={{ marginTop: 6 }} />
          <span className="skeleton screens-sk-button" />
        </div>
        <div className="screens-sk-section screens-sk-links">
          <span className="skeleton" style={{ width: 112, height: 10 }} />
          <span className="skeleton" style={{ width: 84, height: 10 }} />
          <span className="skeleton" style={{ width: 72, height: 10 }} />
        </div>
      </div>
    </div>
  );
}

export function ScreensSkeleton() {
  return (
    <>
      <div className="top b drive-item-top screens-top">
        <PolenMenuButton />
        <span className="skeleton" style={{ width: 88, height: 12 }} />
        <span className="skeleton" style={{ width: 120, height: 12 }} />
        <span className="skeleton" style={{ width: 66, height: 18, borderRadius: 999 }} />
        <span className="sp" />
        <span className="skeleton" style={{ width: 92, height: 28, borderRadius: 999 }} />
      </div>
      <ScreensSkeletonBody />
    </>
  );
}
