import { useCallback } from "react";
import { useNavigate } from "react-router";
import { hasPageBehind } from "./back-guard.tsx";
import { feel } from "./touch.ts";

export function useLeave(parent = "/"): () => void {
  const navigate = useNavigate();
  return useCallback(() => {
    feel("tap");
    if (hasPageBehind(window.history.state)) void navigate(-1);
    else void navigate(parent, { replace: true });
  }, [navigate, parent]);
}
