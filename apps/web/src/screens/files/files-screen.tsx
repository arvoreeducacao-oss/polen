import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { useCompanyMe } from "../company/queries.ts";
import { DriveSharedBody } from "../drive/shared.tsx";
import { useDebounced } from "../drive/sharing.ts";
import { EntryTableLoading } from "./entry-view.tsx";
import { FilesFrame, type FilesFramePlace } from "./files-frame.tsx";
import { MyFilesPlace } from "./my-files-place.tsx";
import { RecentPlace } from "./recent-place.tsx";
import { FilesSearchResults } from "./search-results.tsx";
import { useShownPlace } from "./shown-place.ts";

export function FilesScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const { place, places, ready, query: search } = useShownPlace();
  const companyName = useCompanyMe().data?.company.name ?? "";
  const settled = useDebounced(search.trim(), 200);
  const query = search.trim() ? settled : "";
  const shown = places && query.length > 0 ? "results" : place;

  const clearSearch = () => {
    const next = new URLSearchParams(params);
    next.delete("q");
    setParams(next, { replace: true });
  };

  const pages: Record<FilesFramePlace, { title: string; help: string; body: ReactNode }> = {
    pending: { title: t("files.title"), help: "", body: <EntryTableLoading showEditor={false} /> },
    recent: { title: t("drive.recent.title"), help: t("drive.recent.help"), body: <RecentPlace /> },
    shared: { title: t("drive.shared.title"), help: t("drive.subtitle"), body: <DriveSharedBody /> },
    all: {
      title: t("files.place.mine"),
      help: t(ready ? "files.subtitleDrive" : "files.subtitle", { company: companyName || t("files.theCompany") }),
      body: <MyFilesPlace query={query} />,
    },
    results: {
      title: t("files.results.title", { query }),
      help: companyName ? t("files.results.subtitle", { company: companyName }) : t("files.results.subtitleNoName"),
      body: <FilesSearchResults query={query} onClear={clearSearch} />,
    },
  };
  const page = pages[shown];

  return (
    <FilesFrame place={shown} title={page.title} help={page.help}>
      {page.body}
    </FilesFrame>
  );
}
