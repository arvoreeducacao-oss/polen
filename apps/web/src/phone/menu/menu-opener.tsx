import { useI18n } from "../../lib/i18n.tsx";
import { MenuIcon } from "../../components/icons.tsx";
import { useNeedsYou } from "../needs-you.ts";
import { feel } from "../touch.ts";
import { setMenuOpen, useMenuOpen } from "./menu-open.ts";
import "./menu.css";

const mostShown = 99;

export function MenuOpenerView({
  waiting,
  open = false,
  onOpen,
}: {
  waiting: number;
  open?: boolean;
  onOpen?: () => void;
}) {
  const { t, plural } = useI18n();
  return (
    <button
      type="button"
      className="ph-round-glass ph-glass ph-menu-opener"
      aria-label={waiting > 0 ? plural("phoneScreens.menu.openWaiting", waiting) : t("phoneScreens.menu.open")}
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={!onOpen}
      onClick={onOpen}
      data-el="menu-open"
    >
      <MenuIcon size={24} aria-hidden="true" />
      {waiting > 0 ? (
        <span className="ph-menu-opener-count" aria-hidden="true">
          {waiting > mostShown ? `${mostShown}+` : waiting}
        </span>
      ) : null}
    </button>
  );
}

export function MenuOpener() {
  return (
    <MenuOpenerView
      waiting={useNeedsYou().length}
      open={useMenuOpen()}
      onOpen={() => {
        feel("tap");
        setMenuOpen(true);
      }}
    />
  );
}
