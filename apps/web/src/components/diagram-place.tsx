import { createContext, useContext, type ReactNode } from "react";

type DiagramPlace = { conversationId: string | null };

const DiagramPlaceContext = createContext<DiagramPlace>({ conversationId: null });

export function DiagramPlaceProvider({ conversationId, children }: { conversationId: string; children: ReactNode }) {
  return <DiagramPlaceContext.Provider value={{ conversationId }}>{children}</DiagramPlaceContext.Provider>;
}

export function useDiagramPlace(): DiagramPlace {
  return useContext(DiagramPlaceContext);
}
