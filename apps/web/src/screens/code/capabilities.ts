import { useQuery } from "@tanstack/react-query";
import { codeApi, codeKeys } from "./api.ts";

export function useCapabilities() {
  return useQuery({ queryKey: codeKeys.capabilities, queryFn: codeApi.capabilities, staleTime: 30_000 });
}

export function useSessionPlace(): "this_computer" | "cloud" | null {
  const capabilities = useCapabilities();
  if (capabilities.data?.local) return "this_computer";
  if (capabilities.data?.cloud.available) return "cloud";
  return null;
}
