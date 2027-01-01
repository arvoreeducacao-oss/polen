import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { goToBlock } from "../../screens/work/editable/document/document-place.ts";
import { onDocumentAsked } from "../../screens/work/editable/document/document-requests.ts";
import type { DocumentBlockEditor } from "../../screens/work/editable/document/document-tools.ts";
import { useHeadingRead, useHeadings } from "../../screens/work/editable/document/outline.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";

type OutlineProps = { editor: DocumentBlockEditor; host: RefObject<HTMLElement | null> };

function OutlineSheet({ editor, host, onClose }: OutlineProps & { onClose: () => void }) {
  const { t } = useI18n();
  const headings = useHeadings(editor);
  const { read } = useHeadingRead(host, headings);
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rows.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center" });
  }, [read]);
  return (
    <Sheet title={t("work.document.outline")} onClose={onClose}>
      {(close) =>
        headings.length === 0 ? (
          <p className="ph-page-note">{t("work.document.outlineEmpty")}</p>
        ) : (
          <div className="ph-outline" ref={rows}>
            {headings.map(({ id, depth, text }) => (
              <button
                key={id}
                type="button"
                className="ph-item ph-item-slim ph-outline-row"
                style={{ "--depth": depth } as CSSProperties}
                aria-current={id === read}
                onClick={() => {
                  feel("tap");
                  close();
                  if (host.current) goToBlock(host.current, id);
                }}
              >
                <span className="ph-grow ph-item-title ph-two">{text}</span>
              </button>
            ))}
          </div>
        )
      }
    </Sheet>
  );
}

export function AskedOutline({ artifactId, ...outline }: OutlineProps & { artifactId: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => onDocumentAsked(artifactId, "outline", () => setOpen(true)), [artifactId]);
  return open ? <OutlineSheet {...outline} onClose={() => setOpen(false)} /> : null;
}
