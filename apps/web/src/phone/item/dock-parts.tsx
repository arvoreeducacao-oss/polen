import { PlayIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { feel } from "../touch.ts";

export function DockNote({ wrong = false, children }: { wrong?: boolean; children: ReactNode }) {
  return (
    <p className={wrong ? "ph-dock-note wrong" : "ph-dock-note"} role={wrong ? "alert" : "status"}>
      {children}
    </p>
  );
}

export function AskPill({ label, busy, onAsk }: { label: string; busy: boolean; onAsk: () => void }) {
  return (
    <button
      type="button"
      className="ph-item-ask ph-glass"
      disabled={busy}
      aria-busy={busy}
      onClick={() => {
        feel("tap");
        onAsk();
      }}
    >
      <RastroSeal size={36} radius={999} />
      <span className="ph-cut">{label}</span>
    </button>
  );
}

export function PresentButton({
  isVideo,
  slides = false,
  alone,
  onPresent,
}: {
  isVideo: boolean;
  slides?: boolean;
  alone: boolean;
  onPresent: () => void;
}) {
  const { t } = useI18n();
  const label = t(isVideo ? "video.watch" : "drive.item.present");
  const look = slides ? (alone ? "go wide" : "go ph-present") : alone ? "ph-glass wide" : "ph-glass round";
  return (
    <button
      type="button"
      className={`ph-bt ${look}`}
      aria-label={label}
      onClick={() => {
        feel("tap");
        onPresent();
      }}
    >
      <PlayIcon size={22} weight="fill" aria-hidden="true" />
      {alone || slides ? label : null}
    </button>
  );
}
