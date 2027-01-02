import { LinkBreakIcon } from "../../components/icons.tsx";
import { Link, Navigate, useLocation, useParams } from "react-router";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { PlainScreen } from "../../phone/plain-screen.tsx";
import { driveHomePath } from "../files/places.ts";
import { useDriveAlias } from "./api.ts";
import { DriveGate } from "./drive-gate.tsx";

export function DriveAliasScreen() {
  const { t } = useI18n();
  const { alias = "" } = useParams();
  const location = useLocation();
  const found = useDriveAlias(alias);
  const missing = found.error instanceof ApiError && (found.error.status === 404 || found.error.status === 403);
  return (
    <PlainScreen title={t("drive.title")} parent={driveHomePath}>
      <DriveGate>
        {() => {
          if (found.data) return <Navigate to={`/drive/i/${found.data.item.id}${location.search}`} replace />;
          if (found.isLoading) return <Loading />;
          if (missing || !alias) {
            return (
              <EmptyState icon={<LinkBreakIcon size={26} />} title={t("drive.alias.missing")}>
                <p className="sub2">{t("drive.alias.help")}</p>
                <Link to={driveHomePath} className="btn sm">
                  {t("drive.backToMine")}
                </Link>
              </EmptyState>
            );
          }
          return <ErrorState error={found.error} onRetry={() => void found.refetch()} />;
        }}
      </DriveGate>
    </PlainScreen>
  );
}
