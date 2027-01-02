import { ArrowSquareOutIcon, FileZipIcon } from "../../../components/icons.tsx";
import { useRef, useState } from "react";
import type { HistorySource } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../../components/brand.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { DriveDialog } from "../../drive/drive-dialogs.tsx";
import { emphasisParts } from "./emphasis.ts";

type Guide = {
  steps: MessageKey[];
  fileStep: number;
  file: MessageKey;
  note: MessageKey;
  help: MessageKey;
  helpUrl: string;
  importLabel: MessageKey;
  logo: "openai" | "claude_code";
};

const guides: Record<HistorySource, Guide> = {
  chatgpt: {
    steps: [
      "memory.guide.chatgpt.step1",
      "memory.guide.chatgpt.step2",
      "memory.guide.chatgpt.step3",
      "memory.guide.chatgpt.step4",
      "memory.guide.chatgpt.step5",
    ],
    fileStep: 3,
    file: "memory.guide.chatgpt.file",
    note: "memory.guide.chatgpt.note",
    help: "memory.guide.chatgpt.help",
    helpUrl: "https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data",
    importLabel: "memory.importChatGpt",
    logo: "openai",
  },
  claude: {
    steps: [
      "memory.guide.claude.step1",
      "memory.guide.claude.step2",
      "memory.guide.claude.step3",
      "memory.guide.claude.step4",
      "memory.guide.claude.step5",
    ],
    fileStep: 3,
    file: "memory.guide.claude.file",
    note: "memory.guide.claude.note",
    help: "memory.guide.claude.help",
    helpUrl: "https://support.claude.com/en/articles/9450526-how-can-i-export-my-claude-ai-data",
    importLabel: "memory.importClaude",
    logo: "claude_code",
  },
};

const sources: HistorySource[] = ["chatgpt", "claude"];

function Emphasized({ text }: { text: string }) {
  return (
    <>
      {emphasisParts(text).map((part, index) =>
        part.strong ? <strong key={index}>{part.text}</strong> : <span key={index}>{part.text}</span>,
      )}
    </>
  );
}

export function ImportGuideDialog({
  open,
  initial,
  busy,
  onImport,
  onClose,
}: {
  open: boolean;
  initial: HistorySource;
  busy: boolean;
  onImport: (source: HistorySource) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [source, setSource] = useState<HistorySource>(initial);
  const first = useRef<HTMLButtonElement>(null);
  const guide = guides[source];
  return (
    <DriveDialog open={open} onClose={onClose} title={t("memory.guide.title")} initialFocus={first}>
      <div className="seg import-guide-source" role="radiogroup" aria-label={t("memory.guide.source")}>
        {sources.map((item, index) => (
          <button
            key={item}
            ref={index === 0 ? first : undefined}
            type="button"
            role="radio"
            aria-checked={item === source}
            className={item === source ? "on" : undefined}
            onClick={() => setSource(item)}
          >
            <ProviderLogo provider={guides[item].logo} size={14} />
            {item === "chatgpt" ? "ChatGPT" : "Claude"}
          </button>
        ))}
      </div>
      <ol className="import-guide-steps" key={source}>
        {guide.steps.map((step, index) => (
          <li key={step}>
            <span className="import-guide-number" aria-hidden="true">
              {index + 1}
            </span>
            <div className="import-guide-text">
              <Emphasized text={t(step)} />
              {index === guide.fileStep ? (
                <div className="import-guide-file">
                  <FileZipIcon size={20} aria-hidden="true" />
                  <span>
                    {t("memory.guide.zip")}
                    <span className="import-guide-file-help">{t(guide.file)}</span>
                  </span>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <p className="help import-guide-note">{t(guide.note)}</p>
      <p className="help import-guide-note">{t("memory.guide.dedupe")}</p>
      <div className="dialog-actions">
        <a className="btn g sm import-guide-help" href={guide.helpUrl} target="_blank" rel="noopener noreferrer">
          <ArrowSquareOutIcon size={14} />
          {t(guide.help)}
        </a>
        <span className="sp" />
        <button type="button" className="btn p" disabled={busy} onClick={() => onImport(source)}>
          <ProviderLogo provider={guide.logo} size={16} />
          {t(guide.importLabel)}
        </button>
      </div>
    </DriveDialog>
  );
}
