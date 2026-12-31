import { Link } from "react-router";
import type { DriveMe, DriveSearchResult } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { KindIcon, kindLabel, ownerLabel } from "../../screens/drive/drive-list.tsx";
import { Highlighted } from "../../screens/search/search-result.tsx";
import { feel } from "../touch.ts";

export function DriveRow({ result, me, words }: { result: DriveSearchResult; me: DriveMe; words: readonly string[] }) {
  const { t, relativeTime } = useI18n();
  const { item, snippet, path } = result;
  const place = path.length > 0 ? path.join(" / ") : t(item.ownerId === me.id ? "files.title" : "drive.search.shared");
  return (
    <li className="ph-led">
      <Link
        className="ph-item"
        to={item.kind === "folder" ? `/drive/f/${item.id}` : `/drive/i/${item.id}`}
        onClick={() => feel("tap")}
      >
        <span className="ph-tile ph-kind" aria-hidden="true">
          <KindIcon item={item} />
        </span>
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">
            <Highlighted text={item.title} words={words} />
          </span>
          <span className="sr-only">{t(kindLabel[item.kind])}</span>
          {snippet ? (
            <span className="ph-item-line ph-cut">
              <Highlighted text={snippet} words={words} />
            </span>
          ) : null}
          <span className="ph-item-line ph-cut">
            {place} · {ownerLabel(item, me, t)} · {relativeTime(item.updatedAt)}
          </span>
        </span>
      </Link>
    </li>
  );
}
