import { useSearchParams } from "react-router";
import { useDriveStatus } from "../drive/api.ts";
import { driveIsShown, parsePlace, savedPlace, shownPlace } from "./places.ts";

export function useShownPlace() {
  const [params] = useSearchParams();
  const status = useDriveStatus();
  const state = status.data?.state;
  const requested = parsePlace(params.get("in")) ?? savedPlace();
  return {
    place: shownPlace(requested, { loading: status.isLoading, state }),
    places: driveIsShown(state),
    ready: state === "ready",
    query: params.get("q") ?? "",
  };
}
