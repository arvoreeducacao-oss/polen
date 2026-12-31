import { useI18n } from "../../lib/i18n.tsx";
import { useDriveStatus } from "../../screens/drive/api.ts";
import { statusName } from "../../screens/drive/status.tsx";
import { personOf } from "../../screens/files/my-files.ts";
import type { PhoneFile } from "./files.ts";

export type LineAbout = "place" | "editor" | "owner";

export function useFileLine(): (file: PhoneFile, about: LineAbout) => string {
  const { t, relativeTime } = useI18n();
  const status = useDriveStatus();
  const meId = status.data?.state === "ready" ? status.data.person.id : null;

  const placeOf = ({ place }: PhoneFile): string | null => {
    if (!place) return null;
    if (place.kind === "folder") return place.title;
    if (place.kind === "mine") return t("files.place.mine");
    return t(place.kind === "company" ? "files.tree.company" : "files.tree.shared");
  };
  const personIn = (file: PhoneFile, column: "editor" | "owner"): string | null => {
    const person = file.item ? personOf({ drive: file.item }, column, meId) : null;
    return person?.you ? t("drive.owner.you") : (person?.name ?? null);
  };
  const originOf = ({ origin }: PhoneFile): string | null =>
    origin ? t(origin === "made" ? "files.why.made" : "files.why.uploaded") : null;

  return (file, about) => {
    const first = about === "place" ? placeOf(file) : personIn(file, about);
    const state = file.item?.status ? t(statusName[file.item.status]) : null;
    return [state, first ?? originOf(file), relativeTime(file.at)].filter(Boolean).join(" · ");
  };
}
