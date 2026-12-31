import type { RealtimeVoice, VoiceErrorCode, VoiceTranscriptItem } from "@polen/shared";
import { ApiError, request } from "../../../lib/api.ts";
import { openMicrophone } from "../../../lib/microphone.ts";

export type Caption = { id: string; role: "user" | "assistant"; text: string; final: boolean };

export type SessionError = VoiceErrorCode | "microphone" | "dropped";

type RealtimeEvent = { type: string; itemId: string | null; delta: string | null; transcript: string | null };

function readEvent(raw: unknown): RealtimeEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const type = text(record.type);
  if (!type) return null;
  return {
    type,
    itemId: text(record.item_id) ?? text(record.response_id),
    delta: text(record.delta),
    transcript: text(record.transcript),
  };
}

export function applyRealtimeEvent(captions: Caption[], raw: unknown): Caption[] {
  const event = readEvent(raw);
  const id = event?.itemId;
  if (!event || !id) return captions;
  const upsert = (role: Caption["role"], change: (current: Caption) => Caption) => {
    const index = captions.findIndex((caption) => caption.id === id);
    const current = index >= 0 ? captions[index] : undefined;
    const next = change(current ?? { id, role, text: "", final: false });
    return index >= 0
      ? captions.map((caption, position) => (position === index ? next : caption))
      : [...captions, next];
  };
  switch (event.type) {
    case "conversation.item.input_audio_transcription.delta":
      return upsert("user", (current) => ({ ...current, text: current.text + (event.delta ?? "") }));
    case "conversation.item.input_audio_transcription.completed":
      return upsert("user", (current) => ({ ...current, text: event.transcript ?? current.text, final: true }));
    case "response.output_audio_transcript.delta":
      return upsert("assistant", (current) => ({ ...current, text: current.text + (event.delta ?? "") }));
    case "response.output_audio_transcript.done":
      return upsert("assistant", (current) => ({ ...current, text: event.transcript ?? current.text, final: true }));
    default:
      return captions;
  }
}

export function transcriptOf(captions: Caption[]): VoiceTranscriptItem[] {
  return captions
    .map((caption) => ({ role: caption.role, text: caption.text.trim() }))
    .filter((item) => item.text.length > 0);
}

export type SessionCallbacks = {
  onCaptions: (update: (captions: Caption[]) => Caption[]) => void;
  onLevel: (level: number) => void;
  onError: (error: SessionError) => void;
  onLive: () => void;
};

function rms(analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buffer);
  let sum = 0;
  for (const value of buffer) {
    const centered = (value - 128) / 128;
    sum += centered * centered;
  }
  return Math.sqrt(sum / buffer.length);
}

export class RealtimeSession {
  private peer: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private microphone: MediaStream | null = null;
  private visual: MediaStream | null = null;
  private visualVideo: HTMLVideoElement | null = null;
  private audio: HTMLAudioElement | null = null;
  private context: AudioContext | null = null;
  private frame = 0;
  private lastImageAt = 0;
  private ended = false;
  private readonly callbacks: SessionCallbacks;

  constructor(callbacks: SessionCallbacks) {
    this.callbacks = callbacks;
  }

  async start(input: {
    connectionId: string;
    model: string;
    voice: RealtimeVoice;
    locale: "en" | "pt-BR";
  }): Promise<boolean> {
    try {
      this.microphone = (await openMicrophone()).stream;
    } catch {
      this.callbacks.onError("microphone");
      return false;
    }
    const peer = new RTCPeerConnection();
    this.peer = peer;
    this.audio = new Audio();
    this.audio.autoplay = true;
    peer.ontrack = (event) => {
      const [stream] = event.streams;
      if (!stream || !this.audio) return;
      this.audio.srcObject = stream;
      this.watchLevel(stream);
    };
    peer.onconnectionstatechange = () => {
      if (!this.ended && (peer.connectionState === "failed" || peer.connectionState === "disconnected")) {
        this.callbacks.onError("dropped");
      }
    };
    for (const track of this.microphone.getAudioTracks()) peer.addTrack(track, this.microphone);
    const channel = peer.createDataChannel("oai-events");
    this.channel = channel;
    channel.onopen = () => this.callbacks.onLive();
    channel.onmessage = (message) => {
      let data: unknown;
      try {
        data = JSON.parse(String(message.data));
      } catch {
        return;
      }
      const type = (data as { type?: unknown }).type;
      if (type === "input_audio_buffer.speech_started") this.sendFrame();
      this.callbacks.onCaptions((captions) => applyRealtimeEvent(captions, data));
    };
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    try {
      const answer = await request<{ sdp: string }>("/api/voice/sessions", {
        method: "POST",
        body: JSON.stringify({ ...input, sdp: offer.sdp ?? "" }),
      });
      if (this.ended) return false;
      await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
      return true;
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "unknown";
      this.callbacks.onError(code === "auth" || code === "unavailable" || code === "no_connection" ? code : "unknown");
      this.stop();
      return false;
    }
  }

  setMuted(muted: boolean): void {
    for (const track of this.microphone?.getAudioTracks() ?? []) track.enabled = !muted;
  }

  setVoice(voice: RealtimeVoice): void {
    this.send({ type: "session.update", session: { type: "realtime", audio: { output: { voice } } } });
  }

  async shareVisual(kind: "camera" | "screen" | null): Promise<MediaStream | null> {
    for (const track of this.visual?.getTracks() ?? []) track.stop();
    this.visual = null;
    this.visualVideo = null;
    if (!kind) return null;
    try {
      this.visual =
        kind === "camera"
          ? await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } })
          : await navigator.mediaDevices.getDisplayMedia({ video: true });
    } catch {
      return null;
    }
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = this.visual;
    await video.play().catch(() => undefined);
    this.visualVideo = video;
    this.lastImageAt = 0;
    this.sendFrame();
    return this.visual;
  }

  stop(): void {
    this.ended = true;
    cancelAnimationFrame(this.frame);
    for (const track of this.microphone?.getTracks() ?? []) track.stop();
    for (const track of this.visual?.getTracks() ?? []) track.stop();
    this.channel?.close();
    this.peer?.close();
    void this.context?.close().catch(() => undefined);
    if (this.audio) this.audio.srcObject = null;
    this.peer = null;
    this.channel = null;
  }

  private send(event: unknown): void {
    if (this.channel?.readyState === "open") this.channel.send(JSON.stringify(event));
  }

  private sendFrame(): void {
    const video = this.visualVideo;
    if (!video || video.videoWidth === 0 || Date.now() - this.lastImageAt < 3000) return;
    const scale = Math.min(1, 1024 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    this.lastImageAt = Date.now();
    this.send({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_image", image_url: canvas.toDataURL("image/jpeg", 0.7) }],
      },
    });
  }

  private watchLevel(stream: MediaStream): void {
    this.context = new AudioContext();
    const source = this.context.createMediaStreamSource(stream);
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const buffer = new Uint8Array(analyser.fftSize);
    const tick = () => {
      this.callbacks.onLevel(Math.min(1, rms(analyser, buffer) * 4));
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }
}
