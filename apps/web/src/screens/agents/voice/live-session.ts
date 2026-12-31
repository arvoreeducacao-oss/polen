import {
  AgentVoiceApprovalArgs,
  AgentVoiceAskArgs,
  AgentVoiceErrorCode,
  ApprovalGate,
  LiveServerMessage,
  agentUnreachableAnswer,
  agentVoiceFunctionNames,
  agentVoiceSilenceMs,
  liveInputRate,
  liveOpening,
  liveSocketUrl,
  needsScreenAnswer,
  newsForModel,
  outcomeForModel,
  readBackRequest,
  type LiveFunctionCall,
  type AgentVoiceNews,
  type AgentVoiceOutcome,
  type AgentVoiceSession,
} from "@polen/shared";
import { ApiError, request } from "../../../lib/api.ts";
import { openMicrophone } from "../../../lib/microphone.ts";
import type { Caption } from "../../work/voice/realtime-session.ts";
import { downsample, floatsFromPcm16Base64, pcm16Base64, rateOf } from "./live-audio.ts";

const captureWorkletUrl = "/live-capture.js";
const connectTimeoutMs = 20_000;
const sendEveryFrames = liveInputRate / 10;
const goodbyeGapMs = 1500;
const tickMs = 1000;
const names = agentVoiceFunctionNames;

export type LiveSessionError = AgentVoiceErrorCode | "microphone" | "dropped";

export type LiveSessionCallbacks = {
  onCaptions: (update: (captions: Caption[]) => Caption[]) => void;
  onLevel: (level: number) => void;
  onWorking: (working: boolean) => void;
  onLive: () => void;
  onEnded: () => void;
  onError: (error: LiveSessionError) => void;
};

export function appendCaption(captions: Caption[], role: Caption["role"], text: string, turn: number): Caption[] {
  const id = `${role}-${turn}`;
  const index = captions.findIndex((caption) => caption.id === id);
  if (index < 0) return [...captions, { id, role, text, final: false }];
  return captions.map((caption, position) =>
    position === index ? { ...caption, text: caption.text + text } : caption,
  );
}

export function finishCaptions(captions: Caption[]): Caption[] {
  return captions.map((caption) => (caption.final ? caption : { ...caption, final: true }));
}

function errorCode(error: unknown): AgentVoiceErrorCode {
  if (!(error instanceof ApiError)) return "unknown";
  const parsed = AgentVoiceErrorCode.safeParse(error.code);
  return parsed.success ? parsed.data : "unknown";
}

function rms(analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buffer);
  let sum = 0;
  for (const value of buffer) {
    const centered = (value - 128) / 128;
    sum += centered * centered;
  }
  return Math.sqrt(sum / buffer.length);
}

const loadedWorklets = new WeakSet<AudioContext>();

async function loadCaptureWorklet(audio: AudioContext): Promise<void> {
  if (loadedWorklets.has(audio)) return;
  await audio.audioWorklet.addModule(captureWorkletUrl);
  loadedWorklets.add(audio);
}

export class AgentLiveSession {
  private readonly audio: AudioContext;
  private readonly callbacks: LiveSessionCallbacks;
  private socket: WebSocket | null = null;
  private microphone: MediaStream | null = null;
  private nodes: AudioNode[] = [];
  private inputAnalyser: AnalyserNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private output: GainNode | null = null;
  private readonly playing = new Set<AudioBufferSourceNode>();
  private playhead = 0;
  private turn = 0;
  private heardThisTurn = false;
  private readonly gate = new ApprovalGate();
  private lastActivity = Date.now();
  private calls = 0;
  private ending = false;
  private stopped = false;
  private live = false;
  private muted = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private frame: number | null = null;

  constructor(audio: AudioContext, callbacks: LiveSessionCallbacks) {
    this.audio = audio;
    this.callbacks = callbacks;
  }

  async start(input: { messageId?: string; locale: "en" | "pt-BR" }): Promise<void> {
    let session: AgentVoiceSession;
    try {
      session = await request<AgentVoiceSession>("/api/agent/voice/sessions", {
        method: "POST",
        body: JSON.stringify(input),
      });
    } catch (error) {
      this.fail(errorCode(error));
      return;
    }
    try {
      this.microphone = (await openMicrophone()).stream;
    } catch {
      this.fail("microphone");
      return;
    }
    if (this.stopped) {
      this.release();
      return;
    }
    const socket = new WebSocket(`${liveSocketUrl}?access_token=${encodeURIComponent(session.token)}`);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify({ setup: { model: `models/${session.model}` } }));
    socket.onmessage = (event: MessageEvent<string | ArrayBuffer>) => void this.receive(event.data);
    const dropped = () => {
      if (this.stopped) return;
      if (this.live) this.stop();
      else this.fail("dropped");
    };
    socket.onerror = dropped;
    socket.onclose = dropped;
    this.connectTimer = setTimeout(() => {
      if (!this.live) this.fail("dropped");
    }, connectTimeoutMs);
  }

  say(news: AgentVoiceNews): void {
    this.touch();
    this.send({
      clientContent: { turns: [{ role: "user", parts: [{ text: newsForModel(news) }] }], turnComplete: true },
    });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.release();
    this.callbacks.onEnded();
  }

  private fail(error: LiveSessionError): void {
    if (this.stopped) return;
    this.stopped = true;
    this.release();
    this.callbacks.onError(error);
  }

  private release(): void {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    if (this.ticker) clearInterval(this.ticker);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.connectTimer = null;
    this.ticker = null;
    this.frame = null;
    this.interrupt();
    for (const node of this.nodes) node.disconnect();
    this.nodes = [];
    for (const track of this.microphone?.getTracks() ?? []) track.stop();
    this.microphone = null;
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState <= WebSocket.OPEN) socket.close();
    this.callbacks.onLevel(0);
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private touch(): void {
    this.lastActivity = Date.now();
  }

  private async receive(data: string | ArrayBuffer): Promise<void> {
    const text = typeof data === "string" ? data : new TextDecoder().decode(data);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return;
    }
    const parsed = LiveServerMessage.safeParse(raw);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.setupComplete !== undefined) await this.begin();
    const content = message.serverContent;
    if (content?.interrupted) this.interrupt();
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData) this.play(part.inlineData.data, part.inlineData.mimeType);
    }
    const heard = content?.inputTranscription?.text;
    if (heard) {
      this.touch();
      if (!this.heardThisTurn) this.gate.heard();
      this.heardThisTurn = true;
      this.callbacks.onCaptions((captions) => appendCaption(captions, "user", heard, this.turn));
    }
    const spoken = content?.outputTranscription?.text;
    if (spoken) this.callbacks.onCaptions((captions) => appendCaption(captions, "assistant", spoken, this.turn));
    if (content?.turnComplete) {
      this.turn += 1;
      this.heardThisTurn = false;
      this.callbacks.onCaptions(finishCaptions);
    }
    for (const call of message.toolCall?.functionCalls ?? []) void this.call(call);
    if (message.goAway !== undefined) this.ending = true;
  }

  private async begin(): Promise<void> {
    if (!this.microphone || this.live) return;
    try {
      await loadCaptureWorklet(this.audio);
    } catch {
      this.fail("microphone");
      return;
    }
    if (this.stopped || !this.microphone) return;
    const source = this.audio.createMediaStreamSource(this.microphone);
    const inputAnalyser = this.audio.createAnalyser();
    const capture = new AudioWorkletNode(this.audio, "live-capture");
    const sink = this.audio.createGain();
    sink.gain.value = 0;
    const output = this.audio.createGain();
    const outputAnalyser = this.audio.createAnalyser();
    source.connect(inputAnalyser);
    source.connect(capture);
    capture.connect(sink);
    sink.connect(this.audio.destination);
    output.connect(outputAnalyser);
    outputAnalyser.connect(this.audio.destination);
    this.nodes = [source, inputAnalyser, capture, sink, output, outputAnalyser];
    this.inputAnalyser = inputAnalyser;
    this.outputAnalyser = outputAnalyser;
    this.output = output;
    let frames: Float32Array[] = [];
    let count = 0;
    capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (this.muted) return;
      const frame = downsample(event.data, this.audio.sampleRate);
      frames.push(frame);
      count += frame.length;
      if (count < sendEveryFrames) return;
      const merged = new Float32Array(count);
      let offset = 0;
      for (const chunk of frames) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      frames = [];
      count = 0;
      this.send({
        realtimeInput: { audio: { data: pcm16Base64(merged), mimeType: `audio/pcm;rate=${liveInputRate}` } },
      });
    };
    this.live = true;
    this.touch();
    this.callbacks.onLive();
    this.send({
      clientContent: {
        turns: [{ role: "user", parts: [{ text: liveOpening }] }],
        turnComplete: true,
      },
    });
    this.ticker = setInterval(() => this.tick(), tickMs);
    this.meter();
  }

  private meter(): void {
    const buffer = new Uint8Array(256);
    const draw = () => {
      if (this.stopped) return;
      const input = this.inputAnalyser && !this.muted ? rms(this.inputAnalyser, buffer) : 0;
      const output = this.outputAnalyser ? rms(this.outputAnalyser, buffer) : 0;
      this.callbacks.onLevel(Math.min(1, Math.max(input, output) * 4));
      this.frame = requestAnimationFrame(draw);
    };
    this.frame = requestAnimationFrame(draw);
  }

  private tick(): void {
    if (this.calls > 0 || this.playing.size > 0) {
      this.touch();
      return;
    }
    const quiet = Date.now() - this.lastActivity;
    if (this.ending && quiet > goodbyeGapMs) this.stop();
    else if (quiet > agentVoiceSilenceMs) this.stop();
  }

  private play(data: string, mimeType: string | undefined): void {
    if (!this.output) return;
    const samples = floatsFromPcm16Base64(data);
    if (samples.length === 0) return;
    const buffer = this.audio.createBuffer(1, samples.length, rateOf(mimeType));
    buffer.copyToChannel(samples, 0);
    const node = this.audio.createBufferSource();
    node.buffer = buffer;
    node.connect(this.output);
    const at = Math.max(this.audio.currentTime, this.playhead);
    node.start(at);
    this.playhead = at + buffer.duration;
    this.playing.add(node);
    node.onended = () => {
      this.playing.delete(node);
      this.touch();
    };
    this.touch();
  }

  private interrupt(): void {
    for (const node of this.playing) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        continue;
      }
    }
    this.playing.clear();
    this.playhead = 0;
  }

  private async call(call: LiveFunctionCall): Promise<void> {
    this.calls += 1;
    this.callbacks.onWorking(true);
    this.touch();
    let response: Record<string, unknown>;
    try {
      response = await this.run(call);
    } catch {
      response = { error: agentUnreachableAnswer };
    } finally {
      this.calls -= 1;
      if (this.calls === 0) this.callbacks.onWorking(false);
      this.touch();
    }
    this.send({
      toolResponse: { functionResponses: [{ id: call.id, name: call.name, response, scheduling: "WHEN_IDLE" }] },
    });
  }

  private async run(call: LiveFunctionCall): Promise<Record<string, unknown>> {
    if (call.name === names.ask) {
      const args = AgentVoiceAskArgs.parse(call.args ?? {});
      const outcome = await request<AgentVoiceOutcome>("/api/agent/voice/ask", {
        method: "POST",
        body: JSON.stringify({ text: args.request }),
      });
      return outcomeForModel(outcome);
    }
    if (call.name === names.answerApproval) {
      const args = AgentVoiceApprovalArgs.parse(call.args ?? {});
      if (args.reaction === "ok" && !this.gate.allows(args.id)) return { error: readBackRequest };
      const outcome = await request<AgentVoiceOutcome>(`/api/agent/voice/approvals/${encodeURIComponent(args.id)}`, {
        method: "POST",
        body: JSON.stringify({ reaction: args.reaction, ...(args.always ? { always: true } : {}) }),
      }).catch((error: unknown) => {
        if (errorCode(error) === "needs_screen") return null;
        throw error;
      });
      return outcome ? outcomeForModel(outcome) : { error: needsScreenAnswer };
    }
    if (call.name === names.end) {
      this.ending = true;
      return { ok: true };
    }
    return { error: `Unknown function ${call.name}.` };
  }
}
