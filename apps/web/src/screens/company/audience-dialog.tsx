import { CircleNotchIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { CompanyAudience } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { AudiencePicker, audienceIsValid } from "./audience.tsx";
import { useGroups } from "./queries.ts";
import { Dialog } from "./ui.tsx";

export function AudienceDialog({
  title,
  value,
  onClose,
  onSave,
}: {
  title: string;
  value: CompanyAudience;
  onClose: () => void;
  onSave: (audience: CompanyAudience) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const groups = useGroups();
  const [audience, setAudience] = useState<CompanyAudience>(value);
  const save = useMutation({ mutationFn: () => onSave(audience), onSuccess: onClose });
  return (
    <Dialog labelledBy="company-allowed-audience" onClose={onClose}>
      <h2 className="h2" id="company-allowed-audience">
        {title}
      </h2>
      <div className="co-label co-dialog-body">
        <AudiencePicker value={audience} groups={groups.data ?? []} onChange={setAudience} />
      </div>
      {save.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button type="button" className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="btn p"
          disabled={save.isPending || !audienceIsValid(audience)}
          onClick={() => save.mutate()}
        >
          {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("common.save")}
        </button>
      </div>
    </Dialog>
  );
}
