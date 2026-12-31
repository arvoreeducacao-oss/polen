import { newChatPath } from "./destinations.ts";
import { usePhoneScreens } from "./phone-screens.ts";

export function useNewChatPath(): string {
  return usePhoneScreens() ? newChatPath : "/";
}
