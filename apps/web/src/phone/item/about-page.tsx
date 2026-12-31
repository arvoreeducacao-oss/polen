import type { DriveItem, DriveMe } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { aboutRows } from "../../screens/drive/item-screen.tsx";

export function AboutPage({ item, me }: { item: DriveItem; me: DriveMe }) {
  const words = useI18n();
  const { t } = words;
  return (
    <>
      <dl className="ph-item-facts">
        {aboutRows(item, me, words).map(([label, value]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd className="num">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="ph-page-foot">{t("drive.item.companyOnly")}</p>
    </>
  );
}
