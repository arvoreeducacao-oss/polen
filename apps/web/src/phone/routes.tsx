import { Navigate, useLocation, useSearchParams } from "react-router";
import { composeParam } from "../screens/home/compose-link.ts";
import { HomeScreen } from "../screens/home/home-screen.tsx";
import { SearchScreen } from "../screens/search/search-screen.tsx";
import { ChatsScreen } from "./chats/chats-screen.tsx";
import { newChatPath } from "./destinations.ts";
import { PhoneNewChatScreen } from "./new/new-chat-screen.tsx";
import { usePhoneScreens } from "./phone-screens.ts";
import { PhoneSearchScreen } from "./search/search-screen.tsx";

export function HomeRoute() {
  const phone = usePhoneScreens();
  const { search } = useLocation();
  const [params] = useSearchParams();
  if (!phone) return <HomeScreen />;
  if (params.has(composeParam)) return <Navigate to={{ pathname: newChatPath, search }} replace />;
  return <ChatsScreen />;
}

export function SearchRoute() {
  return usePhoneScreens() ? <PhoneSearchScreen /> : <SearchScreen />;
}

export function NewChatRoute() {
  const phone = usePhoneScreens();
  const { search, state } = useLocation();
  if (!phone) return <Navigate to={{ pathname: "/", search }} state={state} replace />;
  return <PhoneNewChatScreen />;
}
