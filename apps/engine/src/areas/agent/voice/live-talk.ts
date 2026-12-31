import { WebSocket, type RawData } from "ws";
import {
  LiveServerMessage,
  liveInputRate,
  liveSocketUrl,
  type AgentVoiceSession,
  type LiveFunctionCall,
} from "@polen/shared";

const connectTimeoutMs = 20_000;
const maxMessageBytes = 16 * 1024 * 1024;

export type LiveTalkListener = {
  ready: () => void;
  sound: (sound: Buffer) => void;
  interrupted: () => void;
  heard: (text: string) => void;
  spoken: (text: string) => void;
  turnEnded: () => void;
  called: (call: LiveFunctionCall) => void;
  leaving: () => void;
  closed: () => void;
};

function parsed(data: RawData): LiveServerMessage | null {
  const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
  try {
    const message = LiveServerMessage.safeParse(JSON.parse(bytes.toString("utf8")));
    return message.success ? message.data : null;
  } catch {
    return null;
  }
}

export class LiveTalk {
  private readonly socket: WebSocket;
  private readonly listener: LiveTalkListener;
  private readonly readyTimer: NodeJS.Timeout;
  private closed = false;

  constructor(session: AgentVoiceSession, listener: LiveTalkListener, url = liveSocketUrl) {
    this.listener = listener;
    this.socket = new WebSocket(`${url}?access_token=${encodeURIComponent(session.token)}`, {
      handshakeTimeout: connectTimeoutMs,
      maxPayload: maxMessageBytes,
    });
    this.socket.on("open", () => this.send({ setup: { model: `models/${session.model}` } }));
    this.socket.on("message", (data) => this.receive(data));
    this.socket.on("error", () => this.drop());
    this.socket.on("close", () => this.drop());
    this.readyTimer = setTimeout(() => this.drop(), connectTimeoutMs);
  }

  hear(sound: Buffer): void {
    this.send({
      realtimeInput: { audio: { data: sound.toString("base64"), mimeType: `audio/pcm;rate=${liveInputRate}` } },
    });
  }

  hearNothing(): void {
    this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  tell(text: string): void {
    this.send({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true } });
  }

  answer(call: LiveFunctionCall, response: Record<string, unknown>): void {
    this.send({
      toolResponse: { functionResponses: [{ id: call.id, name: call.name, response, scheduling: "WHEN_IDLE" }] },
    });
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.readyTimer);
    if (this.socket.readyState === WebSocket.OPEN) this.socket.close();
    else this.socket.terminate();
  }

  private drop(): void {
    if (this.closed) return;
    this.close();
    this.listener.closed();
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private receive(data: RawData): void {
    const message = this.closed ? null : parsed(data);
    if (!message) return;
    if (message.setupComplete !== undefined) {
      clearTimeout(this.readyTimer);
      this.listener.ready();
    }
    const content = message.serverContent;
    if (content?.interrupted) this.listener.interrupted();
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData) this.listener.sound(Buffer.from(part.inlineData.data, "base64"));
    }
    if (content?.inputTranscription?.text) this.listener.heard(content.inputTranscription.text);
    if (content?.outputTranscription?.text) this.listener.spoken(content.outputTranscription.text);
    if (content?.turnComplete) this.listener.turnEnded();
    for (const call of message.toolCall?.functionCalls ?? []) this.listener.called(call);
    if (message.goAway !== undefined) this.listener.leaving();
  }
}
