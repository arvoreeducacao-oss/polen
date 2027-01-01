import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Navigate, useParams, type RouteObject } from "react-router";
import { driveHomePath, placePath } from "../files/places.ts";
import { DriveAliasScreen } from "./alias-screen.tsx";
import { LazyPage, lazyNamed } from "../../lib/lazy-page.tsx";
import { ItemLoading } from "../../phone/item/item-loading.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { DriveItemFallback } from "./item-skeleton.tsx";
import { OldScreensAddress } from "./old-address.tsx";
import { loadItemScreen, warmDriveItem } from "./warm-item.ts";
import "./drive.css";

const DriveItemScreen = lazyNamed(loadItemScreen, "DriveItemScreen");
const PhoneItemScreen = lazyNamed(() => import("../../phone/item/item-screen.tsx"), "PhoneItemScreen");

function ItemRoute() {
  const client = useQueryClient();
  const { itemId } = useParams();
  const phone = usePhoneScreens();
  useEffect(() => {
    if (itemId) warmDriveItem(client, itemId);
  }, [client, itemId]);
  return phone ? (
    <LazyPage fallback={<ItemLoading />}>
      <PhoneItemScreen />
    </LazyPage>
  ) : (
    <LazyPage fallback={<DriveItemFallback />}>
      <DriveItemScreen />
    </LazyPage>
  );
}

export const driveRoutes: RouteObject[] = [
  { path: "drive", element: <Navigate to={driveHomePath} replace /> },
  { path: "drive/team", element: <Navigate to={driveHomePath} replace /> },
  { path: "drive/shared", element: <Navigate to={placePath("shared")} replace /> },
  { path: "drive/i/:itemId", element: <ItemRoute /> },
  { path: "drive/a/:alias", element: <DriveAliasScreen /> },
  { path: "screenbook", element: <Navigate to={driveHomePath} replace /> },
  { path: "screenbook/:product/*", element: <OldScreensAddress /> },
];
