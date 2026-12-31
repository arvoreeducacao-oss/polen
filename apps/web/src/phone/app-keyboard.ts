import { useEffect } from "react";

declare global {
  interface Window {
    toolsAppKeyboard?: { plain: (on: boolean) => void };
  }
}

export const appKeyboardReadyEvent = "toolsappkeyboardready";

export function usePlainAppKeyboard(): void {
  useEffect(() => {
    const ask = () => window.toolsAppKeyboard?.plain(true);
    ask();
    window.addEventListener(appKeyboardReadyEvent, ask);
    return () => {
      window.removeEventListener(appKeyboardReadyEvent, ask);
      window.toolsAppKeyboard?.plain(false);
    };
  }, []);
}
