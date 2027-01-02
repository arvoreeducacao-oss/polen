import { ArrowSquareOutIcon } from "../../../components/icons.tsx";
import type { ResearchRun } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";

export function SourcesPanel({ run }: { run: ResearchRun }) {
  const { t } = useI18n();
  return (
    <aside className="research-sources" aria-labelledby="research-sources-title">
      <div className="row research-sources-head">
        <h2 className="h2" id="research-sources-title">
          {t("work.research.sourcesTitle")}
        </h2>
        <span className="faint">{run.sources.length}</span>
      </div>
      {run.sources.length === 0 ? (
        <p className="sub2 research-sources-empty">{t("work.research.sourcesEmpty")}</p>
      ) : (
        <ol className="research-source-list">
          {run.sources.map((source) => (
            <li key={source.number}>
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="research-source"
                title={source.url}
              >
                <span className="research-source-domain">
                  <span className="research-source-badge">{source.domain.charAt(0).toUpperCase()}</span>
                  {source.domain}
                  <span className="sp" />
                  <span className="research-source-number">{source.number}</span>
                </span>
                <span className="research-source-title">
                  {source.title}
                  <ArrowSquareOutIcon size={12} className="faint" />
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
