import { Navigate, type RouteObject } from "react-router";
import { driveHomePath, placePath } from "../files/places.ts";
import { DriveAliasScreen } from "./alias-screen.tsx";
import { LazyPage, lazyNamed } from "../../lib/lazy-page.tsx";
import { ItemLoading } from "../../phone/item/item-loading.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { DriveItemFallback } from "./item-skeleton.tsx";
import { OldScreensAddress } from "./old-address.tsx";
import "./drive.css";

const DriveItemScreen = lazyNamed(() => import("./item-screen.tsx"), "DriveItemScreen");
const PhoneItemScreen = lazyNamed(() => import("../../phone/item/item-screen.tsx"), "PhoneItemScreen");

function ItemRoute() {
  return usePhoneScreens() ? (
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
