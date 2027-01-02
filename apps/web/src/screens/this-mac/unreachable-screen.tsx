import { ArrowClockwiseIcon, WifiSlashIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { CompanyServerMoveBody, type CompanyServerMoveOutcome } from "@polen/shared";
import { EmptyState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { companyAccountApi, useCompanyAccount } from "../welcome/account.ts";
import "./this-mac.css";

export const windowOpenPath = "/window/open";

export function windowOpenHref(search: string): string {
  const shell = new URLSearchParams(search).get("shell");
  return shell ? `${windowOpenPath}?shell=${encodeURIComponent(shell)}` : windowOpenPath;
}

export function homeHref(search: string): string {
  const shell = new URLSearchParams(search).get("shell");
  return shell ? `/?shell=${encodeURIComponent(shell)}` : "/";
}

type Step = "choose" | "address" | "disconnect";
type AddressError = Exclude<CompanyServerMoveOutcome, "moved"> | "invalid" | "unknown";

export function UnreachableScreen() {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>("choose");
  return (
    <main className="main" style={{ minHeight: "100dvh" }}>
      <EmptyState icon={<WifiSlashIcon size={24} />} title={t("executor.window.unreachableTitle")}>
        <p className="sub2">{t("executor.window.unreachableBody")}</p>
        {step === "address" ? (
          <AddressForm onCancel={() => setStep("choose")} />
        ) : step === "disconnect" ? (
          <DisconnectConfirm onCancel={() => setStep("choose")} />
        ) : (
          <>
            <a className="btn p" href={windowOpenHref(window.location.search)}>
              <ArrowClockwiseIcon size={16} aria-hidden="true" />
              {t("executor.window.retry")}
            </a>
            <div className="row unreachable-more">
              <button type="button" className="btn g sm" onClick={() => setStep("address")}>
                {t("executor.window.changeAddress")}
              </button>
              <button type="button" className="btn g sm" onClick={() => setStep("disconnect")}>
                {t("executor.window.disconnect")}
              </button>
            </div>
          </>
        )}
      </EmptyState>
    </main>
  );
}

function AddressForm({ onCancel }: { onCancel: () => void }) {
  const { t } = useI18n();
  const account = useCompanyAccount(true);
  const [typed, setTyped] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<AddressError | null>(null);
  const address = typed ?? account.data?.server ?? "";
  const save = async () => {
    const body = CompanyServerMoveBody.safeParse({ server: address.trim() });
    if (!body.success) {
      setError("invalid");
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const moved = await companyAccountApi.moveServer(body.data.server);
      if (moved.outcome === "moved") {
        window.location.assign(windowOpenHref(window.location.search));
        return;
      }
      setError(moved.outcome);
    } catch {
      setError("unknown");
    }
    setWorking(false);
  };
  return (
    <form
      className="unreachable-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="lbl" htmlFor="company-address">
        {t("executor.window.addressLabel")}
      </label>
      <div className={`field${error ? " err" : ""}`}>
        <input
          id="company-address"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={address}
          aria-invalid={error ? true : undefined}
          aria-describedby="company-address-help"
          onChange={(event) => {
            setTyped(event.target.value);
            setError(null);
          }}
        />
      </div>
      {error ? (
        <p className="help err" id="company-address-help" role="alert">
          {t(`executor.window.addressError.${error}`)}
        </p>
      ) : (
        <p className="help" id="company-address-help">
          {t("executor.window.addressHelp")}
        </p>
      )}
      <div className="row unreachable-actions">
        <button type="button" className="btn g" onClick={onCancel}>
          {t("executor.window.cancel")}
        </button>
        <button type="submit" className="btn p" disabled={working || address.trim() === ""}>
          {working ? t("executor.window.addressChecking") : t("executor.window.addressSave")}
        </button>
      </div>
    </form>
  );
}

function DisconnectConfirm({ onCancel }: { onCancel: () => void }) {
  const { t } = useI18n();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const disconnect = async () => {
    setWorking(true);
    setFailed(false);
    try {
      await companyAccountApi.unlink();
      window.location.assign(homeHref(window.location.search));
    } catch {
      setFailed(true);
      setWorking(false);
    }
  };
  return (
    <div className="unreachable-form">
      <p className="sub2">{t("executor.window.disconnectBody")}</p>
      {failed ? (
        <p className="help err" role="alert">
          {t("executor.window.disconnectFailed")}
        </p>
      ) : null}
      <div className="row unreachable-actions">
        <button type="button" className="btn g" onClick={onCancel}>
          {t("executor.window.cancel")}
        </button>
        <button type="button" className="btn danger" disabled={working} onClick={() => void disconnect()}>
          {t("executor.window.disconnectConfirm")}
        </button>
      </div>
    </div>
  );
}
