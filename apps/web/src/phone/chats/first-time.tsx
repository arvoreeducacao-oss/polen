import { CaretRightIcon, DownloadSimpleIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useDataSummary } from "../../screens/home/bring-card.tsx";
import { homeTemplates } from "../../screens/home/templates.tsx";
import { newChatPath } from "../destinations.ts";
import { feel } from "../touch.ts";
import type { ConnectNeed } from "./needs-card.tsx";

export function ConnectFirst({ connect }: { connect: ConnectNeed }) {
  const { t } = useI18n();
  return (
    <section className="ph-group" aria-labelledby="ph-connect">
      <div className="ph-hero">
        <div className="ph-hero-head">
          <RastroSeal size={40} radius={999} />
          <span className="ph-grow">
            <h2 id="ph-connect" className="ph-hero-title">
              {t("phoneScreens.first.connect")}
            </h2>
            <span className="ph-hero-line">{t("phoneScreens.first.connectHelp")}</span>
          </span>
        </div>
        <div className="ph-hero-go">
          <Link className="ph-bt go wide" to={connect.path} onClick={() => feel("tap")}>
            {t(connect.again ? "phoneScreens.needs.connectAgain" : "phoneScreens.needs.connect")}
          </Link>
        </div>
      </div>
    </section>
  );
}

export function FirstTime({ connect }: { connect: ConnectNeed | null }) {
  const { t } = useI18n();
  const imported = useDataSummary().data?.importedChats ?? 0;
  return (
    <>
      {connect ? <ConnectFirst connect={connect} /> : null}
      <section aria-labelledby="ph-start">
        <div className="ph-section">
          <h2 id="ph-start">{t("phoneScreens.first.start")}</h2>
        </div>
        <div className="ph-led">
          {homeTemplates.map(({ id, icon: TemplateIcon, title, hint, text }) => (
            <Link
              key={id}
              className="ph-item"
              to={newChatPath}
              state={{ draft: t(text) }}
              onClick={() => feel("tap")}
              data-el={`template-${id}`}
            >
              <span className="ph-tile" aria-hidden="true">
                <TemplateIcon size={22} weight="fill" />
              </span>
              <span className="ph-grow">
                <span className="ph-item-title ph-cut">{t(title)}</span>
                <span className="ph-item-line ph-cut">{t(hint)}</span>
              </span>
              <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
            </Link>
          ))}
          {imported === 0 ? (
            <Link className="ph-item" to="/import" onClick={() => feel("tap")}>
              <span className="ph-tile" aria-hidden="true">
                <DownloadSimpleIcon size={22} weight="bold" />
              </span>
              <span className="ph-grow">
                <span className="ph-item-title ph-cut">{t("phoneScreens.first.bring")}</span>
                <span className="ph-item-line ph-cut">{t("phoneScreens.first.bringHelp")}</span>
              </span>
              <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </section>
    </>
  );
}
