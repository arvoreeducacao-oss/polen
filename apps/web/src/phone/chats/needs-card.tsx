import { CaretRightIcon, ChatCircleTextIcon, HandIcon, PlugsConnectedIcon, WaveformIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link } from "react-router";
import { agentVoicePath } from "@polen/shared";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { CallButton } from "../call/call-button.tsx";
import { useAppCalls } from "../call/use-call.ts";
import type { NeedsYouItem } from "../needs-you.ts";
import { feel } from "../touch.ts";
import { NotifyLine } from "./notify-line.tsx";

const closedRows = 3;

function NeedsLead({ from }: { from: NeedsYouItem["from"] }) {
  if (from === "agent") return <RastroSeal size={40} radius={999} />;
  const Shape = from === "question" ? ChatCircleTextIcon : HandIcon;
  return (
    <span className="ph-tile" aria-hidden="true">
      <Shape size={22} weight="fill" />
    </span>
  );
}

function NeedsRow({ item }: { item: NeedsYouItem }) {
  return (
    <Link className="ph-item" to={item.to} onClick={() => feel("tap")} data-el="needs-you-row">
      <NeedsLead from={item.from} />
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{item.title}</span>
        {item.line ? <span className="ph-item-line ph-cut">{item.line}</span> : null}
      </span>
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
    </Link>
  );
}

export type ConnectNeed = { path: string; again: boolean };

function ConnectRow({ connect }: { connect: ConnectNeed }) {
  const { t } = useI18n();
  return (
    <Link className="ph-item" to={connect.path} onClick={() => feel("tap")} data-el="needs-you-connect">
      <span className="ph-tile" aria-hidden="true">
        <PlugsConnectedIcon size={22} weight="fill" />
      </span>
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">
          {t(connect.again ? "phoneScreens.needs.connectAgain" : "phoneScreens.needs.connect")}
        </span>
        <span className="ph-item-line ph-cut">{t("phoneScreens.needs.connectHelp")}</span>
      </span>
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
    </Link>
  );
}

function TalkButton() {
  const { t } = useI18n();
  if (useAppCalls()) return <CallButton hero />;
  return (
    <Link
      className="ph-bt round"
      to={agentVoicePath}
      aria-label={t("phoneScreens.needs.talk")}
      onClick={() => feel("tap")}
    >
      <WaveformIcon size={22} weight="bold" aria-hidden="true" />
    </Link>
  );
}

function NeedsHero({ item, voice }: { item: NeedsYouItem; voice: boolean }) {
  const { t } = useI18n();
  return (
    <div className="ph-hero">
      <div className="ph-hero-head">
        <NeedsLead from={item.from} />
        <span className="ph-grow">
          <span className="ph-hero-title ph-two">{item.title}</span>
          {item.line ? <span className="ph-hero-line ph-two">{item.line}</span> : null}
        </span>
      </div>
      <div className="ph-hero-go">
        <Link className="ph-bt go wide" to={item.to} onClick={() => feel("tap")} data-el="needs-you-open">
          {item.from === "question"
            ? t("question.answer")
            : t(item.answers ? "phoneScreens.needs.open" : "phoneScreens.needs.review")}
        </Link>
        {item.from === "agent" && voice ? <TalkButton /> : null}
      </div>
    </div>
  );
}

export function NeedsCard({
  items,
  connect,
  voice,
}: {
  items: readonly NeedsYouItem[];
  connect: ConnectNeed | null;
  voice: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const count = items.length + (connect ? 1 : 0);
  if (count === 0) return null;
  const [first, ...rest] = items;
  const shown = open || rest.length <= closedRows ? rest : rest.slice(0, closedRows - 1);
  return (
    <section aria-labelledby="ph-needs">
      <div className="ph-section">
        <h2 id="ph-needs">{t("phoneScreens.needs.title")}</h2>
        <span className="ph-section-count num">{count}</span>
        {shown.length < rest.length ? (
          <button type="button" className="ph-section-go" onClick={() => setOpen(true)}>
            {t("phoneScreens.needs.all")}
          </button>
        ) : null}
      </div>
      <div className="ph-group ph-led">
        {connect ? <ConnectRow connect={connect} /> : null}
        {first ? <NeedsHero item={first} voice={voice} /> : null}
        {shown.map((item) => (
          <NeedsRow key={item.id} item={item} />
        ))}
        {items.length > 0 ? <NotifyLine /> : null}
      </div>
    </section>
  );
}
