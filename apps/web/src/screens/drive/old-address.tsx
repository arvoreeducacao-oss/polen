import { SquaresFourIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useLocation, useParams } from "react-router";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { PlainScreen } from "../../phone/plain-screen.tsx";
import { driveHomePath } from "../files/places.ts";
import { driveApi } from "./api.ts";
import { DriveGate } from "./drive-gate.tsx";

const Key = /^[a-z0-9][a-z0-9-]{0,119}$/;
const ScreenHash = /^#[a-z0-9][a-z0-9-]{0,119}\/v\d{1,6}$/;

export function oldAddressTarget(
  found: { itemId: string; fileId: string; proposal: string | null },
  asked: string | null,
  hash: string,
): string {
  const focus = found.itemId === found.fileId && asked && Key.test(asked) ? `?proposal=${asked}` : "";
  return `/drive/i/${found.itemId}${focus}${ScreenHash.test(hash) ? hash : ""}`;
}

export function OldScreensAddress() {
  const { t } = useI18n();
  const { product = "" } = useParams();
  const location = useLocation();
  const asked = new URLSearchParams(location.search).get("proposal");
  const proposal = asked && Key.test(asked) ? asked : null;
  const known = Key.test(product);
  const found = useQuery({
    queryKey: ["drive", "screenbook-address", product, proposal],
    queryFn: () => driveApi.screenbookAddress(product, proposal),
    enabled: known,
    retry: false,
  });
  const missing = !known || (found.error instanceof ApiError && found.error.status === 404);
  return (
    <PlainScreen title={t("drive.kind.screens")} parent={driveHomePath}>
      <DriveGate>
        {() => {
          if (missing) {
            return (
              <EmptyState icon={<SquaresFourIcon size={22} />} title={t("drive.screens.oldAddress.missing")}>
                <p>{t("drive.screens.oldAddress.missingHelp")}</p>
                <Link to={driveHomePath} className="btn sm g">
                  {t("drive.backToMine")}
                </Link>
              </EmptyState>
            );
          }
          if (found.isLoading) return <Loading />;
          if (found.error || !found.data)
            return <ErrorState error={found.error} onRetry={() => void found.refetch()} />;
          return <Navigate to={oldAddressTarget(found.data, proposal, location.hash)} replace />;
        }}
      </DriveGate>
    </PlainScreen>
  );
}
