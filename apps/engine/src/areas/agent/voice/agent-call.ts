import type { RawData, WebSocket } from "ws";
import { z } from "zod";
import {
  AgentCallAnswer,
  AgentVoiceApprovalArgs,
  AgentVoiceAskArgs,
  AgentVoiceError,
  ApprovalGate,
  agentCallReturnMs,
  agentUnreachableAnswer,
  agentVoiceFunctionNames,
  agentVoiceSilenceMs,
  liveOpening,
  liveOutputRate,
  needsScreenAnswer,
  newsForModel,
  outcomeForModel,
  readBackRequest,
  type AgentCallArrival,
  type AgentCallPhase,
  type AgentCallShown,
  type AgentVoiceErrorCode,
  type AgentVoiceNews,
  type AgentVoiceOutcome,
  type LiveFunctionCall,
} from "@polen/shared";
import { LiveTalk } from "./live-talk.ts";
import type { AgentVoice } from "./service.ts";

const bytesPerMs = (liveOutputRate * 2) / 1000;
const maxKeptBytes = bytesPerMs * 30_000;
const maxShownChars = 4000;
const maxShownCards = 8;
const names = agentVoiceFunctionNames;

export const agentCallTimes = {
  goodbyeMs: 1500,
  returnMs: agentCallReturnMs,
  showMs: 120,
  silenceMs: agentVoiceSilenceMs,
  tickMs: 1000,
  waitingMs: 4 * 60_000,
};
export type AgentCallTimes = typeof agentCallTimes;

const FromPhone = z.discriminatedUnion("type", [
  z.object({ type: z.literal("muted"), on: z.boolean() }),
  z.object({ type: z.literal("page"), message: AgentCallAnswer }),
]);
type FromPhone = z.infer<typeof FromPhone>;

type ToPhone = { type: "answered" | "quiet" | "end" } | { type: "show"; shown: AgentCallShown };

function bytesOf(data: RawData): Buffer {
  return Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
}

function fromPhone(data: RawData): FromPhone | null {
  try {
    const message = FromPhone.safeParse(JSON.parse(bytesOf(data).toString("utf8")));
    return message.success ? message.data : null;
  } catch {
    return null;
  }
}

function errorCode(error: unknown): AgentVoiceErrorCode {
  return error instanceof AgentVoiceError ? error.code : "unknown";
}

function answeredByTouch(title: string, reaction: string, outcome: AgentVoiceOutcome): string {
  return [
    `The person answered the card "${title}" by touch with "${reaction}", so it is settled: do not ask about it again.`,
    `Tell them in a few words what happened: ${JSON.stringify(outcomeForModel(outcome))}`,
  ].join("\n");
}

export type AgentCallOptions = {
  voice: Pick<AgentVoice, "start" | "ask" | "decide" | "subscribe" | "waiting">;
  arrival: AgentCallArrival;
  onOver: () => void;
  liveUrl?: string;
  times?: Partial<AgentCallTimes>;
};

export class AgentCall {
  private readonly voice: AgentCallOptions["voice"];
  private readonly arrival: AgentCallArrival;
  private readonly onOver: () => void;
  private readonly liveUrl: string | undefined;
  private readonly times: AgentCallTimes;
  private readonly gate = new ApprovalGate();
  private phone: WebSocket | null = null;
  private talk: LiveTalk | null = null;
  private stopNews: (() => void) | null = null;
  private away: NodeJS.Timeout | null = null;
  private ticker: NodeJS.Timeout | null = null;
  private showing: NodeJS.Timeout | null = null;
  private hushing: NodeJS.Timeout | null = null;
  private kept: Buffer[] = [];
  private shown: Omit<AgentCallShown, "phase"> = { words: "", said: "", cards: [] };
  private lastShown = "";
  private isStarted = false;
  private isAnswered = false;
  private isOver = false;
  private isEnding = false;
  private isMuted = false;
  private isWaiting = false;
  private isHeard = false;
  private isNewTurn = true;
  private running = 0;
  private playsUntil = 0;
  private lastActivity = Date.now();

  constructor(options: AgentCallOptions) {
    this.voice = options.voice;
    this.arrival = options.arrival;
    this.onOver = options.onOver;
    this.liveUrl = options.liveUrl;
    this.times = { ...agentCallTimes, ...options.times };
  }

  attach(phone: WebSocket): void {
    const before = this.phone;
    this.phone = phone;
    before?.terminate();
    if (this.away) clearTimeout(this.away);
    this.away = null;
    phone.on("message", (data, isBinary) => {
      if (this.phone === phone) this.receive(data, isBinary);
    });
    phone.on("error", () => undefined);
    phone.on("close", (code) => this.left(phone, code));
    if (this.isAnswered) this.tellPhone({ type: "answered" });
    this.lastShown = "";
    this.showNow();
    for (const sound of this.kept.splice(0)) phone.send(sound);
    if (this.isStarted) return;
    this.isStarted = true;
    void this.begin();
  }

  end(): void {
    if (this.isOver) return;
    this.tellPhone({ type: "end" });
    this.isOver = true;
    this.stopNews?.();
    if (this.away) clearTimeout(this.away);
    if (this.ticker) clearInterval(this.ticker);
    if (this.showing) clearTimeout(this.showing);
    if (this.hushing) clearTimeout(this.hushing);
    this.kept = [];
    this.talk?.close();
    this.phone?.close(1000);
    this.onOver();
  }

  private fail(error: AgentVoiceErrorCode): void {
    this.shown = { ...this.shown, error };
    this.showNow();
    this.end();
  }

  private left(phone: WebSocket, code: number): void {
    if (this.phone !== phone || this.isOver) return;
    this.phone = null;
    if (code === 1000) this.end();
    else this.away = setTimeout(() => this.end(), this.times.returnMs);
  }

  private async begin(): Promise<void> {
    const { locale, messageId } = this.arrival;
    try {
      const session = await this.voice.start({ locale, ...(messageId ? { messageId } : {}) });
      if (this.isOver) return;
      this.talk = new LiveTalk(
        session,
        {
          ready: () => this.ready(),
          sound: (sound) => this.play(sound),
          interrupted: () => this.interrupted(),
          heard: (text) => this.heard(text),
          spoken: (text) => this.spoken(text),
          turnEnded: () => {
            this.isHeard = false;
            this.isNewTurn = true;
          },
          called: (call) => void this.answer(call),
          leaving: () => {
            this.isEnding = true;
          },
          closed: () => (this.isAnswered ? this.end() : this.fail("unavailable")),
        },
        this.liveUrl,
      );
    } catch (error) {
      if (!this.isOver) this.fail(errorCode(error));
    }
  }

  private ready(): void {
    if (this.isAnswered || this.isOver) return;
    this.isAnswered = true;
    this.touch();
    this.stopNews = this.voice.subscribe((news) => this.heed(news));
    this.ticker = setInterval(() => this.tick(), this.times.tickMs);
    this.tellPhone({ type: "answered" });
    this.talk?.tell(liveOpening);
    this.refreshCards();
    this.show();
  }

  private receive(data: RawData, isBinary: boolean): void {
    if (isBinary) {
      if (this.isAnswered && !this.isMuted) this.talk?.hear(bytesOf(data));
      return;
    }
    const message = fromPhone(data);
    if (!message) return;
    if (message.type === "muted") {
      if (message.on && !this.isMuted) this.talk?.hearNothing();
      this.isMuted = message.on;
      this.touch();
      return;
    }
    this.answeredOnScreen(message.message);
  }

  private answeredOnScreen(answer: AgentCallAnswer): void {
    if (!this.isAnswered) return;
    this.touch();
    if (answer.do === "say") {
      this.gate.heard();
      this.shown = { ...this.shown, said: answer.text };
      this.talk?.tell(answer.text);
      this.show();
      return;
    }
    const card = this.shown.cards.find(({ id }) => id === answer.id);
    if (!card || (answer.reaction === "ok" && card.needsScreen)) {
      this.refreshCards();
      return;
    }
    this.shown = { ...this.shown, cards: this.shown.cards.filter(({ id }) => id !== card.id) };
    void this.work(async () => {
      const outcome = await this.voice.decide(card.id, answer.reaction, answer.always ?? false);
      this.learn(outcome);
      this.talk?.tell(answeredByTouch(card.title, answer.reaction, outcome));
    }).catch(() => this.refreshCards());
  }

  private heed(news: AgentVoiceNews): void {
    this.touch();
    this.isWaiting = false;
    this.talk?.tell(newsForModel(news));
    this.refreshCards();
    this.show();
  }

  private play(sound: Buffer): void {
    this.touch();
    this.playsUntil = Math.max(Date.now(), this.playsUntil) + sound.length / bytesPerMs;
    if (this.phone) this.phone.send(sound);
    else this.keep(sound);
    this.show();
  }

  private keep(sound: Buffer): void {
    this.kept.push(sound);
    let bytes = this.kept.reduce((total, piece) => total + piece.length, 0);
    while (bytes > maxKeptBytes) bytes -= this.kept.shift()?.length ?? bytes;
  }

  private interrupted(): void {
    this.playsUntil = 0;
    this.kept = [];
    this.tellPhone({ type: "quiet" });
    this.show();
  }

  private heard(text: string): void {
    this.touch();
    if (!this.isHeard) this.gate.heard();
    this.shown = { ...this.shown, said: `${this.isHeard ? this.shown.said : ""}${text}`.slice(-maxShownChars) };
    this.isHeard = true;
    this.show();
  }

  private spoken(text: string): void {
    this.shown = { ...this.shown, words: `${this.isNewTurn ? "" : this.shown.words}${text}`.slice(-maxShownChars) };
    this.isNewTurn = false;
    this.show();
  }

  private async answer(call: LiveFunctionCall): Promise<void> {
    const response = await this.work(() => this.run(call)).catch(() => ({ error: agentUnreachableAnswer }));
    this.talk?.answer(call, response);
  }

  private async run(call: LiveFunctionCall): Promise<Record<string, unknown>> {
    if (call.name === names.ask) {
      const { request } = AgentVoiceAskArgs.parse(call.args ?? {});
      return this.learn(await this.voice.ask(request));
    }
    if (call.name === names.answerApproval) {
      const { id, reaction, always } = AgentVoiceApprovalArgs.parse(call.args ?? {});
      if (reaction === "ok" && !this.gate.allows(id)) return { error: readBackRequest };
      try {
        return this.learn(await this.voice.decide(id, reaction, always ?? false));
      } catch (error) {
        if (errorCode(error) === "needs_screen") return { error: needsScreenAnswer };
        throw error;
      }
    }
    if (call.name === names.end) {
      this.isEnding = true;
      return { ok: true };
    }
    return { error: `Unknown function ${call.name}.` };
  }

  private async work<T>(job: () => Promise<T>): Promise<T> {
    this.running += 1;
    this.touch();
    this.show();
    try {
      return await job();
    } finally {
      this.running -= 1;
      this.touch();
      this.show();
    }
  }

  private learn(outcome: AgentVoiceOutcome): Record<string, unknown> {
    this.isWaiting = outcome.working;
    this.refreshCards();
    return outcomeForModel(outcome);
  }

  private refreshCards(): void {
    void this.voice
      .waiting()
      .then((cards) => {
        this.shown = { ...this.shown, cards: cards.slice(-maxShownCards) };
        this.show();
      })
      .catch(() => undefined);
  }

  private tick(): void {
    if (this.running > 0 || Date.now() < this.playsUntil) {
      this.touch();
      return;
    }
    const quietMs = Date.now() - this.lastActivity;
    const longest = this.isWaiting || this.isMuted ? this.times.waitingMs : this.times.silenceMs;
    if (quietMs > (this.isEnding ? this.times.goodbyeMs : longest)) this.end();
  }

  private touch(): void {
    this.lastActivity = Date.now();
  }

  private phase(): AgentCallPhase {
    if (!this.isAnswered) return "calling";
    if (Date.now() < this.playsUntil) return "speaking";
    return this.running > 0 || this.isWaiting ? "working" : "listening";
  }

  private show(): void {
    if (this.showing || this.isOver) return;
    this.showing = setTimeout(() => {
      this.showing = null;
      this.showNow();
    }, this.times.showMs);
  }

  private showNow(): void {
    const shown: AgentCallShown = { ...this.shown, phase: this.phase() };
    const text = JSON.stringify(shown);
    if (text !== this.lastShown) {
      this.lastShown = text;
      this.tellPhone({ type: "show", shown });
    }
    if (shown.phase !== "speaking" || this.isOver) return;
    if (this.hushing) clearTimeout(this.hushing);
    this.hushing = setTimeout(() => this.show(), this.playsUntil - Date.now() + 1);
  }

  private tellPhone(message: ToPhone): void {
    if (!this.isOver) this.phone?.send(JSON.stringify(message));
  }
}
