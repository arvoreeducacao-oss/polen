type LeaveTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;

export function withdrawOnLeave(options: {
  target: LeaveTarget;
  pending: () => Iterable<string>;
  withdraw: (approvalId: string) => Promise<unknown>;
  withdrawn?: () => void;
}): () => void {
  const sent = new Set<string>();
  const send = () => {
    const ids = [...options.pending()].filter((id) => !sent.has(id));
    if (ids.length === 0) return;
    for (const id of ids) sent.add(id);
    void Promise.allSettled(ids.map((id) => options.withdraw(id))).then(() => options.withdrawn?.());
  };
  options.target.addEventListener("pagehide", send);
  return () => {
    options.target.removeEventListener("pagehide", send);
    send();
  };
}
