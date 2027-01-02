import { PlusIcon, XIcon } from "@phosphor-icons/react";
import { TerminalIcon, TerminalWindowIcon } from "../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { TerminalServerMessage, type TerminalInfo } from "@polen/shared";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";

const theme = {
  background: "#101413",
  foreground: "#D7E0DB",
  cursor: "#D7E0DB",
  selectionBackground: "#2E6A4766",
  green: "#7FD39E",
  brightGreen: "#7FD39E",
  red: "#F09A8C",
  brightRed: "#F09A8C",
  brightBlack: "#7C8783",
};

function socketUrl(ticket: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/code/terminal-socket?ticket=${encodeURIComponent(ticket)}`;
}

function TerminalView({ sessionId, terminal }: { sessionId: string; terminal: TerminalInfo }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"connecting" | "open" | "closed" | "failed">("connecting");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const xterm = new Terminal({
      theme,
      fontFamily: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
      fontSize: 12.5,
      lineHeight: 1.35,
      cursorBlink: true,
      scrollback: 5000,
      convertEol: false,
    });
    const fit = new FitAddon();
    xterm.loadAddon(fit);
    xterm.open(element);
    let socket: WebSocket | null = null;
    let disposed = false;
    const sendSize = () => {
      try {
        fit.fit();
      } catch {
        return;
      }
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "resize", cols: xterm.cols, rows: xterm.rows }));
      }
    };
    const observer = new ResizeObserver(() => sendSize());
    observer.observe(element);
    const input = xterm.onData((data) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "input", data }));
    });
    setState("connecting");
    void codeApi
      .terminalTicket(sessionId, terminal.id)
      .then(({ ticket }) => {
        if (disposed) return;
        socket = new WebSocket(socketUrl(ticket));
        socket.onopen = () => {
          setState("open");
          sendSize();
          xterm.focus();
        };
        socket.onmessage = (event) => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(String(event.data));
          } catch {
            return;
          }
          const message = TerminalServerMessage.safeParse(parsed);
          if (!message.success) return;
          if (message.data.type === "output") xterm.write(message.data.data);
          else setState("closed");
        };
        socket.onclose = () => {
          if (!disposed) setState((current) => (current === "open" ? "closed" : "failed"));
        };
      })
      .catch(() => {
        if (!disposed) setState("failed");
      });
    return () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      socket?.close();
      xterm.dispose();
    };
  }, [sessionId, terminal.id, attempt]);

  return (
    <div className="code-term-wrap">
      {terminal.kind === "agent" ? <div className="code-term-hint">{t("code.terminal.agentHint")}</div> : null}
      <div className="code-term" ref={host} data-el="terminal" />
      {state === "failed" || state === "closed" ? (
        <div className="row code-term-state">
          <span>{state === "closed" ? t("code.terminal.closed") : t("code.terminal.failed")}</span>
          <button className="btn sm" onClick={() => setAttempt((value) => value + 1)}>
            {t("code.terminal.reconnect")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function TerminalTab({ sessionId, workPath }: { sessionId: string; workPath: string }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const terminals = useQuery({
    queryKey: codeKeys.terminals(sessionId),
    queryFn: () => codeApi.terminals(sessionId),
    refetchInterval: 5000,
  });
  const [selected, setSelected] = useState("agent");
  const [failed, setFailed] = useState(false);

  if (terminals.isLoading) return <Loading />;
  if (terminals.error || !terminals.data)
    return <ErrorState error={terminals.error} onRetry={() => void terminals.refetch()} />;
  if (!terminals.data.available) {
    return (
      <EmptyState icon={<TerminalWindowIcon size={24} />} title={t("code.terminal.unavailable")}>
        <p className="sub2">{t("code.terminal.unavailableHelp")}</p>
      </EmptyState>
    );
  }
  const list = terminals.data.terminals;
  const current = list.find((item) => item.id === selected) ?? list[0];

  const create = async () => {
    setFailed(false);
    try {
      const result = await codeApi.createTerminal(sessionId);
      await client.invalidateQueries({ queryKey: codeKeys.terminals(sessionId) });
      setSelected(result.terminal.id);
    } catch {
      setFailed(true);
    }
  };

  const close = async (terminal: TerminalInfo) => {
    await codeApi.closeTerminal(sessionId, terminal.id).catch(() => undefined);
    if (selected === terminal.id) setSelected("agent");
    void client.invalidateQueries({ queryKey: codeKeys.terminals(sessionId) });
  };

  const label = (terminal: TerminalInfo) => {
    if (terminal.kind === "agent") return t("code.terminal.agent");
    if (terminal.kind === "dev_server") {
      const port = terminal.url ? new URL(terminal.url).port : "";
      return port ? t("code.terminal.devServerPort", { port }) : t("code.terminal.devServer");
    }
    return terminal.title;
  };

  return (
    <div className="code-terminals">
      <div className="row code-term-bar" role="tablist" aria-label={t("code.tab.terminal")}>
        {list.map((terminal) => (
          <span key={terminal.id} className={`chip code-term-chip${terminal.id === current?.id ? " s" : ""}`}>
            <button
              type="button"
              role="tab"
              aria-selected={terminal.id === current?.id}
              onClick={() => setSelected(terminal.id)}
            >
              <TerminalIcon size={14} />
              {label(terminal)}
              {!terminal.running && terminal.kind !== "agent" ? (
                <span className="faint">· {t("code.terminal.stopped")}</span>
              ) : null}
            </button>
            {terminal.kind !== "agent" ? (
              <button
                type="button"
                className="code-term-close"
                aria-label={t("code.terminal.close", { name: label(terminal) })}
                onClick={() => void close(terminal)}
              >
                <XIcon size={11} />
              </button>
            ) : null}
          </span>
        ))}
        <button type="button" className="chip" aria-label={t("code.terminal.new")} onClick={() => void create()}>
          <PlusIcon size={14} />
        </button>
        {failed ? <span className="help err">{t("code.terminal.createFailed")}</span> : null}
        <span className="sp" />
        <span className="faint mono code-ellipsis code-term-cwd" title={workPath}>
          {workPath}
        </span>
      </div>
      {current ? <TerminalView key={current.id} sessionId={sessionId} terminal={current} /> : null}
    </div>
  );
}
