import { useCallback } from "react";
import { useNavigate } from "react-router";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { shareableDriveUrl } from "../../screens/drive/share-link.ts";
import { useCompanyAccount } from "../../screens/welcome/account.ts";
import { newChatPath } from "../destinations.ts";

const longestPassage = 600;

export function shortPassage(quote: string): string {
  const passage = quote.replace(/\s+/g, " ").trim();
  return passage.length > longestPassage ? `${passage.slice(0, longestPassage).trimEnd()}…` : passage;
}

export type About = { quote: string } | { slide: number };

export function useAskAbout(item: DriveItem, on: boolean): (about?: About) => void {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data: account } = useCompanyAccount(on);
  return useCallback(
    (about) => {
      const place = { title: item.title, url: shareableDriveUrl(item, account, window.location.origin) };
      const draft = !about
        ? t("phoneScreens.item.askDraft", place)
        : "quote" in about
          ? t("phoneScreens.item.askPassage", { ...place, quote: shortPassage(about.quote) })
          : t("phoneScreens.item.askSlide", { ...place, index: about.slide });
      void navigate(newChatPath, { state: { draft } });
    },
    [t, navigate, account, item],
  );
}
