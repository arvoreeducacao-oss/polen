import { matchPath, useLocation } from "react-router";
import { useKnownItem } from "./known-item.ts";

const itemPath = "/drive/i/:itemId";

export function useScreensFullPage(): boolean {
  const { pathname } = useLocation();
  const itemId = matchPath(itemPath, pathname)?.params.itemId;
  return useKnownItem(itemId)?.kind === "screens";
}
