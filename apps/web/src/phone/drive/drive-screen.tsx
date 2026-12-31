import { useSearchParams } from "react-router";
import { PhoneListedScreen } from "./folder-screen.tsx";
import { PhoneFindScreen } from "./find-screen.tsx";
import { PhoneFoldersScreen } from "./folders-screen.tsx";
import { PhoneDriveHome } from "./home-screen.tsx";
import { drivePlaceOf } from "./paths.ts";
import { PhoneRecentScreen } from "./recent-screen.tsx";

export function PhoneDriveScreen() {
  const [params] = useSearchParams();
  switch (drivePlaceOf(params)) {
    case "find":
      return <PhoneFindScreen />;
    case "recent":
      return <PhoneRecentScreen />;
    case "folders":
      return <PhoneFoldersScreen />;
    case "shared":
      return <PhoneListedScreen key="shared" place="shared" />;
    case "mine":
      return <PhoneListedScreen key="mine" place="mine" />;
    default:
      return <PhoneDriveHome />;
  }
}
