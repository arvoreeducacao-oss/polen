import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n.tsx";

export function formatElapsed(milliseconds: number): string {
  const total = Math.floor(milliseconds / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function useElapsed(active: boolean): string {
  const startedAt = useRef(Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return formatElapsed(now - startedAt.current);
}

export function PresenterNotes({ text }: { text: string }) {
  const { t } = useI18n();
  const paragraphs = text.split(/\r?\n/).filter((line) => line.trim());
  if (paragraphs.length === 0) return <p className="deck-notes-empty">{t("slides.present.noNotes")}</p>;
  return (
    <>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </>
  );
}
