import { useCallback, useState, type ReactNode } from "react";
import { CompanyPersonAvatar } from "../components/company-person-avatar.tsx";
import { useI18n } from "../lib/i18n.tsx";
import { usePreferences } from "../lib/queries.ts";
import { useCompanyMe } from "../screens/company/queries.ts";
import { AccountSheet } from "./account/account-sheet.tsx";
import { feel } from "./touch.ts";

export function AccountButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const company = useCompanyMe().data;
  const preferences = usePreferences().data;
  const personId = company?.person.id ?? null;
  const name = company?.person.name || preferences?.name || t("app.name");
  return (
    <>
      <button
        type="button"
        className="ph-hit"
        aria-label={t("phoneScreens.account")}
        aria-haspopup="dialog"
        onClick={() => {
          feel("tap");
          setOpen(true);
        }}
      >
        <CompanyPersonAvatar orgId={personId} name={name} className="ph-av" />
      </button>
      {open ? <AccountSheet name={name} personId={personId} onClose={close} /> : null}
    </>
  );
}

export function PhoneTop({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="ph-top">
      <h1 className="ph-cut">{title}</h1>
      {children}
      <AccountButton />
    </header>
  );
}
