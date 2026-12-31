import { connect as connectPlain, type Socket } from "node:net";
import { connect as connectTls, type ConnectionOptions } from "node:tls";

export type SmtpSecurity = "starttls" | "implicit" | "none";

export type SmtpStage = "connect" | "greeting" | "hello" | "tls" | "auth" | "sender" | "recipient" | "data";

export type SmtpOptions = {
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string | null;
  password: string | null;
  clientName: string;
  timeoutMs?: number;
  tls?: Pick<ConnectionOptions, "ca" | "servername" | "rejectUnauthorized">;
};

export type MailEnvelope = { from: string; to: string; message: string };

export type MailTransport = { send: (envelope: MailEnvelope) => Promise<void> };

export class SmtpError extends Error {
  readonly stage: SmtpStage;
  readonly code: number | null;

  constructor(stage: SmtpStage, code: number | null) {
    super(code === null ? `smtp ${stage} failed` : `smtp ${stage} answered ${code}`);
    this.stage = stage;
    this.code = code;
  }

  get permanent(): boolean {
    if (this.code === null || this.code < 500) return false;
    return this.stage === "sender" || this.stage === "recipient" || this.stage === "data";
  }
}

type Reply = { code: number; lines: string[] };

const replyLine = /^(\d{3})([ -])(.*)$/;

class SmtpSession {
  private socket: Socket;
  private buffer = "";
  private lines: string[] = [];
  private waiting: { resolve: (reply: Reply) => void; reject: (error: Error) => void } | null = null;
  private ready: Reply[] = [];
  private failure: Error | null = null;
  private readonly onData = (chunk: Buffer) => this.read(chunk.toString("latin1"));
  private readonly onError = (error: Error) => this.fail(error);
  private readonly onClose = () => this.fail(new Error("connection closed"));

  constructor(socket: Socket) {
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: Socket): void {
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
  }

  private detach(socket: Socket): void {
    socket.off("data", this.onData);
    socket.off("error", this.onError);
    socket.off("close", this.onClose);
  }

  private fail(error: Error): void {
    this.failure ??= error;
    const waiting = this.waiting;
    this.waiting = null;
    waiting?.reject(this.failure);
  }

  private read(text: string): void {
    this.buffer += text;
    if (this.buffer.length > 64 * 1024) {
      this.fail(new Error("reply too long"));
      this.socket.destroy();
      return;
    }
    let end = this.buffer.indexOf("\r\n");
    while (end >= 0) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      this.take(line);
      end = this.buffer.indexOf("\r\n");
    }
  }

  private take(line: string): void {
    const match = replyLine.exec(line) ?? /^(\d{3})()$/.exec(line);
    if (!match) {
      this.fail(new Error("malformed reply"));
      this.socket.destroy();
      return;
    }
    this.lines.push(match[3] ?? "");
    if (match[2] === "-") return;
    const reply = { code: Number(match[1]), lines: this.lines };
    this.lines = [];
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting) waiting.resolve(reply);
    else this.ready.push(reply);
  }

  next(): Promise<Reply> {
    const queued = this.ready.shift();
    if (queued) return Promise.resolve(queued);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
    });
  }

  async command(line: string, stage: SmtpStage, expected: readonly number[]): Promise<Reply> {
    this.socket.write(`${line}\r\n`);
    return this.expect(stage, expected);
  }

  async expect(stage: SmtpStage, expected: readonly number[]): Promise<Reply> {
    let reply: Reply;
    try {
      reply = await this.next();
    } catch {
      throw new SmtpError(stage, null);
    }
    if (!expected.includes(reply.code)) throw new SmtpError(stage, reply.code);
    return reply;
  }

  async upgrade(options: ConnectionOptions, timeoutMs: number): Promise<void> {
    const plain = this.socket;
    this.detach(plain);
    plain.on("error", () => undefined);
    const secure = await new Promise<Socket>((resolve, reject) => {
      const socket = connectTls({ ...options, socket: plain }, () => resolve(socket));
      socket.once("error", reject);
    });
    secure.setTimeout(timeoutMs, () => secure.destroy(new Error("timeout")));
    this.socket = secure;
    this.buffer = "";
    this.lines = [];
    this.ready = [];
    this.attach(secure);
  }

  write(text: string): void {
    this.socket.write(text);
  }

  close(): void {
    this.detach(this.socket);
    this.socket.on("error", () => undefined);
    this.socket.end();
    this.socket.destroy();
  }
}

function open(options: SmtpOptions, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const tlsOptions: ConnectionOptions = { host: options.host, port: options.port, ...options.tls };
    const socket =
      options.security === "implicit"
        ? connectTls(tlsOptions, () => resolve(socket))
        : connectPlain({ host: options.host, port: options.port }, () => resolve(socket));
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error("timeout")));
    socket.once("error", reject);
  });
}

function capabilities(reply: Reply): Set<string> {
  return new Set(reply.lines.slice(1).map((line) => line.trim().toUpperCase()));
}

function authMethods(found: Set<string>): Set<string> {
  for (const line of found) {
    if (line.startsWith("AUTH ") || line.startsWith("AUTH=")) return new Set(line.slice(5).split(/\s+/));
  }
  return new Set();
}

export function dotStuff(message: string): string {
  const normalized = message.replace(/\r?\n/g, "\r\n");
  const stuffed = normalized.replace(/(^|\r\n)\./g, "$1..");
  return stuffed.endsWith("\r\n") ? stuffed : `${stuffed}\r\n`;
}

const safeAddress = /^[^\s<>()\r\n,;:"]+@[^\s<>()\r\n,;:"]+$/;

export class SmtpTransport implements MailTransport {
  private readonly options: SmtpOptions;
  private readonly timeoutMs: number;

  constructor(options: SmtpOptions) {
    this.options = options;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async send(envelope: MailEnvelope): Promise<void> {
    if (!safeAddress.test(envelope.from) || !safeAddress.test(envelope.to)) throw new SmtpError("sender", 501);
    let socket: Socket;
    try {
      socket = await open(this.options, this.timeoutMs);
    } catch {
      throw new SmtpError("connect", null);
    }
    const session = new SmtpSession(socket);
    try {
      await session.expect("greeting", [220]);
      let hello = await session.command(`EHLO ${this.options.clientName}`, "hello", [250]);
      if (this.options.security === "starttls") {
        if (!capabilities(hello).has("STARTTLS")) throw new SmtpError("tls", null);
        await session.command("STARTTLS", "tls", [220]);
        try {
          await session.upgrade({ servername: this.options.host, ...this.options.tls }, this.timeoutMs);
        } catch {
          throw new SmtpError("tls", null);
        }
        hello = await session.command(`EHLO ${this.options.clientName}`, "hello", [250]);
      }
      if (this.options.user !== null) await this.authenticate(session, capabilities(hello));
      await session.command(`MAIL FROM:<${envelope.from}>`, "sender", [250]);
      await session.command(`RCPT TO:<${envelope.to}>`, "recipient", [250, 251]);
      await session.command("DATA", "data", [354]);
      session.write(`${dotStuff(envelope.message)}.\r\n`);
      await session.expect("data", [250]);
      await session.command("QUIT", "data", [221]).catch(() => undefined);
    } finally {
      session.close();
    }
  }

  private async authenticate(session: SmtpSession, found: Set<string>): Promise<void> {
    const user = this.options.user ?? "";
    const password = this.options.password ?? "";
    const methods = authMethods(found);
    if (methods.has("PLAIN")) {
      const token = Buffer.from(`\u0000${user}\u0000${password}`, "utf8").toString("base64");
      await session.command(`AUTH PLAIN ${token}`, "auth", [235]);
      return;
    }
    if (methods.has("LOGIN")) {
      await session.command("AUTH LOGIN", "auth", [334]);
      await session.command(Buffer.from(user, "utf8").toString("base64"), "auth", [334]);
      await session.command(Buffer.from(password, "utf8").toString("base64"), "auth", [235]);
      return;
    }
    throw new SmtpError("auth", null);
  }
}
