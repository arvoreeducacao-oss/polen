import { CaretLeftIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { useLeave } from "./leave.ts";
import { usePhoneScreens } from "./phone-screens.ts";
import { RoomButton } from "./room.tsx";
import "./plain-screen.css";

type Head = { title: string; subtitle?: string | null; parent?: string };

function PlainHead({ title, subtitle, parent }: Head) {
  const { t } = useI18n();
  const leave = useLeave(parent);
  return (
    <header className="ph-screen ph-plain-head">
      <RoomButton label={t("common.back")} onClick={leave}>
        <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
      </RoomButton>
      <div className="ph-grow">
        <span className="ph-plain-title ph-cut">{title}</span>
        {subtitle ? <span className="ph-item-line ph-cut">{subtitle}</span> : null}
      </div>
    </header>
  );
}

export function ScreenHead(head: Head) {
  return usePhoneScreens() ? <PlainHead {...head} /> : null;
}

export function PlainScreen({ className, children, ...head }: Head & { className?: string; children: ReactNode }) {
  const phone = usePhoneScreens();
  const classes = ["main", className, phone ? "ph-plain" : null].filter(Boolean).join(" ");
  return (
    <main className={classes}>
      {phone ? <PlainHead {...head} /> : null}
      {children}
    </main>
  );
}

export function HeadedOnPhone({ children, ...head }: Head & { children: ReactNode }) {
  return usePhoneScreens() ? <PlainScreen {...head}>{children}</PlainScreen> : children;
}
