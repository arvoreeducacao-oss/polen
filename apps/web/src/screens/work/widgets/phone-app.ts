export const widgetOnPhoneMessage = "polen-widget-on-phone";
export const widgetAddingEvent = "polen-widget-adding";

const answerMs = 600;

export function askPhoneToAdd(widget: { id: string; title: string }): Promise<boolean> {
  const app = window.ReactNativeWebView;
  if (!app) return Promise.resolve(false);
  return new Promise((answer) => {
    const settle = (adding: boolean) => {
      clearTimeout(timer);
      window.removeEventListener(widgetAddingEvent, taken);
      answer(adding);
    };
    const taken = (event: Event) => {
      if (event instanceof CustomEvent && (event.detail as { id?: unknown } | null)?.id === widget.id) settle(true);
    };
    const timer = setTimeout(() => settle(false), answerMs);
    window.addEventListener(widgetAddingEvent, taken);
    app.postMessage(JSON.stringify({ type: widgetOnPhoneMessage, id: widget.id, title: widget.title }));
  });
}
