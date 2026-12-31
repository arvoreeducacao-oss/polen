import { Link } from "react-router";
import { RastroSeal } from "../components/rastro.tsx";
import { useI18n } from "../lib/i18n.tsx";
import { feel } from "./touch.ts";

export type ConnectNeed = { path: string; again: boolean };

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
