import {
  ArrowSquareOutIcon,
  ArrowsClockwiseIcon,
  ClockCounterClockwiseIcon,
  GitBranchIcon,
} from "../../components/icons.tsx";
import type { Message } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useAnswerFacts } from "../../components/answer.ts";
import type { AssistantActions } from "../../components/message-view.tsx";
import { explainAuto } from "../../lib/auto-choice.ts";
import { formatMessageTime, useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { ModelPage } from "../composer/add-pages.tsx";
import { sameModel } from "../composer/pick-model.ts";
import { ChoiceRow, OpenRow } from "../rows.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";

type Page = "all" | "retry" | "versions";

const pageTitles: Record<Page, MessageKey> = {
  all: "phoneScreens.chat.answer",
  retry: "chat.retryWith",
  versions: "phoneScreens.chat.versions",
};

export type AnswerChoices = Pick<AssistantActions, "versions" | "onSelectVersion" | "onRetry" | "onBranch">;

export function siteOf(url: string): string | null {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}

function Sources({ message }: { message: Message }) {
  const { t } = useI18n();
  const sources = message.parts.flatMap((part) => {
    const site = part.type === "source" ? siteOf(part.url) : null;
    return part.type === "source" && site ? [{ url: part.url, title: part.title, site }] : [];
  });
  if (sources.length === 0) return null;
  return (
    <section aria-labelledby="ph-answer-sources">
      <h3 id="ph-answer-sources" className="ph-page-group">
        {t("phoneScreens.chat.sources")}
      </h3>
      {sources.map((source) => (
        <a
          key={source.url}
          className="ph-item ph-item-slim"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => feel("tap")}
        >
          <span className="ph-grow">
            <span className="ph-item-title ph-cut">{source.title || source.site}</span>
            <span className="ph-item-line ph-cut">{source.site}</span>
          </span>
          <ArrowSquareOutIcon size={18} weight="bold" className="ph-faint" aria-hidden="true" />
        </a>
      ))}
    </section>
  );
}

function AutoReason({ message, model }: { message: Message; model: string }) {
  const { t } = useI18n();
  if (!message.auto) return null;
  const { title, reason, source, skipped } = explainAuto(message.auto, model, t);
  return (
    <section aria-labelledby="ph-answer-auto">
      <h3 id="ph-answer-auto" className="ph-page-group">
        {title}
      </h3>
      {[reason, source, skipped].map((text) =>
        text ? (
          <p key={text} className="ph-answer-why">
            {text}
          </p>
        ) : null,
      )}
    </section>
  );
}

export function AnswerSheet({
  message,
  versions,
  onSelectVersion,
  onRetry,
  onBranch,
  onClose,
}: { message: Message; onClose: () => void } & AnswerChoices) {
  const { t, locale } = useI18n();
  const { page, open, lead } = useSheetPages<Page>("all");
  const models = useModels().data?.models ?? [];
  const { modelName, metaText } = useAnswerFacts(message);
  const failed = message.status === "error";
  const facts = [formatMessageTime(locale, message.finishedAt ?? message.createdAt), metaText].filter(Boolean);

  return (
    <Sheet title={t(pageTitles[page])} onClose={onClose} lead={lead}>
      {(close) =>
        page === "retry" && onRetry ? (
          <>
            {message.auto ? <p className="ph-page-note">{t("auto.staysAuto")}</p> : null}
            <ModelPage
              comparing={false}
              noAuto
              value={{ model: message.model, effort: null, compareWith: null }}
              onPick={({ model }) => {
                const option = models.find((item) => sameModel(item, model));
                if (option) onRetry(option);
                close();
              }}
            />
          </>
        ) : page === "versions" && versions && onSelectVersion ? (
          <div role="radiogroup" aria-label={t("phoneScreens.chat.versions")}>
            {Array.from({ length: versions.count }, (_, index) => (
              <ChoiceRow
                key={index}
                label={t("phoneScreens.chat.version", { number: index + 1 })}
                chosen={index === versions.index}
                onPick={() => {
                  if (index !== versions.index) onSelectVersion(index);
                  close();
                }}
              />
            ))}
          </div>
        ) : (
          <>
            <div className="ph-sheet-rows">
              {onBranch && !failed ? (
                <OpenRow
                  icon={GitBranchIcon}
                  label={t("chat.branch")}
                  onOpen={() => {
                    onBranch();
                    close();
                  }}
                />
              ) : null}
              {onRetry ? (
                <OpenRow
                  icon={ArrowsClockwiseIcon}
                  label={t("chat.retryWith")}
                  value={modelName}
                  onOpen={() => open("retry")}
                />
              ) : null}
              {versions && onSelectVersion ? (
                <OpenRow
                  icon={ClockCounterClockwiseIcon}
                  label={t("phoneScreens.chat.versions")}
                  value={t("phoneScreens.chat.versionAt", { index: versions.index + 1, count: versions.count })}
                  onOpen={() => open("versions")}
                />
              ) : null}
            </div>
            <Sources message={message} />
            {modelName ? <AutoReason message={message} model={modelName} /> : null}
            <p className="ph-page-foot">{facts.join(" · ")}</p>
          </>
        )
      }
    </Sheet>
  );
}
