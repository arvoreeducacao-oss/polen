import { createContext, useContext } from "react";
import type { Stops } from "../use-stops.ts";

export const FileSheetContext = createContext<Stops | null>(null);

export function useFileSheet(): Stops {
  const handle = useContext(FileSheetContext);
  if (!handle) throw new Error("A file on the phone is drawn inside its sheet.");
  return handle;
}
