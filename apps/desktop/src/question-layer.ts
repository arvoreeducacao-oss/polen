import { WebContentsView, type BrowserWindow } from "electron";
import {
  thisComputerQuestionPath,
  type ExecutorAnswer,
  type ExecutorQuestionText,
  type ExecutorStepAction,
  type ExecutorStepText,
} from "@polen/shared";
import { layerAnswer } from "./question-answer.ts";

const readyCheck = `new Promise((resolve) => {
  const started = Date.now();
  const check = () => {
    if (window.polenQuestion) resolve(true);
    else if (Date.now() - started > 10000) resolve(false);
    else setTimeout(check, 50);
  };
  check();
})`;

const cancelCall = "window.polenQuestion && window.polenQuestion.cancel()";

const cardCheck = `new Promise((resolve) => {
  const started = Date.now();
  const check = () => {
    if (document.querySelector('[data-el="this-computer-question"]')) resolve(true);
    else if (Date.now() - started > 5000) resolve(false);
    else setTimeout(check, 50);
  };
  check();
})`;

const checkText: ExecutorQuestionText = {
  title: "Smoke test",
  detail: "Smoke test",
  code: null,
  reason: null,
  points: [],
  allow: "Allow",
  always: null,
  deny: "Deny",
};

export class QuestionLayer {
  private view: WebContentsView | null = null;
  private host: BrowserWindow | null = null;
  private loaded: Promise<boolean> | null = null;
  private line: Promise<unknown> = Promise.resolve();
  private readonly origin: () => string;

  constructor(origin: () => string) {
    this.origin = origin;
  }

  ask(window: BrowserWindow, text: ExecutorQuestionText, signal?: AbortSignal): Promise<ExecutorAnswer | null> {
    const turn = this.line.then(() => this.askNow(window, text, signal));
    this.line = turn.catch(() => undefined);
    return turn;
  }

  step(
    window: BrowserWindow,
    text: ExecutorStepText,
    reopen: () => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<ExecutorStepAction | null> {
    const turn = this.line.then(() => this.stepNow(window, text, reopen, signal));
    this.line = turn.catch(() => undefined);
    return turn;
  }

  async opensForCheck(window: BrowserWindow): Promise<boolean> {
    const view = this.attach(window);
    if (!(await this.ready(view))) return false;
    const asked = view.webContents.executeJavaScript(`window.polenQuestion.ask(${JSON.stringify(checkText)})`);
    const shown: unknown = await view.webContents.executeJavaScript(cardCheck);
    await view.webContents.executeJavaScript(cancelCall);
    return shown === true && (await asked) === "deny";
  }

  private async askNow(
    window: BrowserWindow,
    text: ExecutorQuestionText,
    signal?: AbortSignal,
  ): Promise<ExecutorAnswer | null> {
    if (signal?.aborted) return "deny";
    if (window.isDestroyed() || !this.origin()) return null;
    const view = this.attach(window);
    if (!(await this.ready(view))) {
      this.drop();
      return null;
    }
    if (signal?.aborted) return "deny";
    this.bringUp(window, view);
    const cancel = () => void view.webContents.executeJavaScript(cancelCall).catch(() => undefined);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const value: unknown = await view.webContents.executeJavaScript(
        `window.polenQuestion.ask(${JSON.stringify(text)})`,
        true,
      );
      return signal?.aborted ? "deny" : layerAnswer(value, text);
    } catch {
      this.drop();
      return signal?.aborted ? "deny" : null;
    } finally {
      signal?.removeEventListener("abort", cancel);
      if (!view.webContents.isDestroyed()) view.setVisible(false);
    }
  }

  private async stepNow(
    window: BrowserWindow,
    text: ExecutorStepText,
    reopen: () => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<ExecutorStepAction | null> {
    if (signal.aborted) return "closed";
    if (window.isDestroyed() || !this.origin()) return null;
    const view = this.attach(window);
    if (!(await this.ready(view))) {
      this.drop();
      return null;
    }
    if (signal.aborted) return "closed";
    this.bringUp(window, view);
    const close = () => void view.webContents.executeJavaScript(cancelCall).catch(() => undefined);
    signal.addEventListener("abort", close, { once: true });
    try {
      while (!signal.aborted) {
        const value: unknown = await view.webContents.executeJavaScript(
          `window.polenQuestion.step(${JSON.stringify(text)})`,
          true,
        );
        if (value !== "reopen") return value === "cancel" && !signal.aborted ? "cancel" : "closed";
        await reopen().catch(() => false);
      }
      return "closed";
    } catch {
      this.drop();
      return null;
    } finally {
      signal.removeEventListener("abort", close);
      if (!view.webContents.isDestroyed()) view.setVisible(false);
    }
  }

  private bringUp(window: BrowserWindow, view: WebContentsView): void {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    this.place();
    view.setVisible(true);
    view.webContents.focus();
  }

  private attach(window: BrowserWindow): WebContentsView {
    if (this.view && this.host === window && !this.view.webContents.isDestroyed()) return this.view;
    this.drop();
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
    });
    view.setBackgroundColor("#00000000");
    view.setVisible(false);
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (event) => event.preventDefault());
    view.webContents.on("render-process-gone", () => this.drop());
    window.contentView.addChildView(view);
    window.on("resize", this.place);
    window.once("closed", () => {
      if (this.host === window) this.forget();
    });
    this.view = view;
    this.host = window;
    this.loaded = view.webContents.loadURL(`${this.origin()}${thisComputerQuestionPath}`).then(
      () => true,
      () => false,
    );
    this.place();
    return view;
  }

  private async ready(view: WebContentsView): Promise<boolean> {
    if (!(await this.loaded)) return false;
    try {
      return (await view.webContents.executeJavaScript(readyCheck)) === true;
    } catch {
      return false;
    }
  }

  private readonly place = () => {
    if (!this.view || !this.host || this.host.isDestroyed()) return;
    const [width = 0, height = 0] = this.host.getContentSize();
    this.view.setBounds({ x: 0, y: 0, width, height });
  };

  private drop(): void {
    const { view, host } = this;
    this.forget();
    if (host && !host.isDestroyed()) {
      host.off("resize", this.place);
      if (view) host.contentView.removeChildView(view);
    }
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
  }

  private forget(): void {
    this.view = null;
    this.host = null;
    this.loaded = null;
  }
}
