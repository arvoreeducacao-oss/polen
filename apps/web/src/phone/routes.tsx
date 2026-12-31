import { Navigate, useLocation } from "react-router";
import { HomeScreen } from "../screens/home/home-screen.tsx";
import { SearchScreen } from "../screens/search/search-screen.tsx";
import { PhoneNewChatScreen } from "./new/new-chat-screen.tsx";
import { usePhoneScreens } from "./phone-screens.ts";
import { PhoneSearchScreen } from "./search/search-screen.tsx";

export function HomeRoute() {
  return usePhoneScreens() ? <PhoneNewChatScreen /> : <HomeScreen />;
}

export function SearchRoute() {
  return usePhoneScreens() ? <PhoneSearchScreen /> : <SearchScreen />;
}

export function NewChatRoute() {
  const { search, state } = useLocation();
  return <Navigate to={{ pathname: "/", search }} state={state} replace />;
}
