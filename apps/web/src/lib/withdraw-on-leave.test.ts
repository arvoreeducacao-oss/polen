import { describe, expect, it, vi } from "vitest";
import { withdrawOnLeave } from "./withdraw-on-leave.ts";

const settle = async () => {
  for (let hop = 0; hop < 4; hop += 1) await new Promise((done) => setTimeout(done, 0));
};

type Withdraw = (approvalId: string) => Promise<boolean>;

function setup(ids: string[], withdraw = vi.fn<Withdraw>().mockResolvedValue(true)) {
  const target = new EventTarget();
  const withdrawn = vi.fn();
  const leave = withdrawOnLeave({ target, pending: () => ids, withdraw, withdrawn });
  return { target, withdraw, withdrawn, leave };
}

describe("withdrawOnLeave", () => {
  it("withdraws every pending approval when the screen goes away, then reports it once", async () => {
    const { withdraw, withdrawn, leave } = setup(["apr_1", "apr_2"]);
    expect(withdraw).not.toHaveBeenCalled();
    leave();
    expect(withdraw.mock.calls).toEqual([["apr_1"], ["apr_2"]]);
    await settle();
    expect(withdrawn).toHaveBeenCalledTimes(1);
  });

  it("withdraws on pagehide, and does not send the same approval again when the screen goes away", () => {
    const ids = ["apr_1"];
    const { target, withdraw, leave } = setup(ids);
    target.dispatchEvent(new Event("pagehide"));
    expect(withdraw.mock.calls).toEqual([["apr_1"]]);
    ids.push("apr_2");
    leave();
    expect(withdraw.mock.calls).toEqual([["apr_1"], ["apr_2"]]);
    target.dispatchEvent(new Event("pagehide"));
    ids.push("apr_3");
    target.dispatchEvent(new Event("pagehide"));
    expect(withdraw).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when no approval waits, and still reports after a withdraw fails", async () => {
    const empty = setup([]);
    empty.leave();
    await settle();
    expect(empty.withdraw).not.toHaveBeenCalled();
    expect(empty.withdrawn).not.toHaveBeenCalled();
    const failing = setup(["apr_1"], vi.fn<Withdraw>().mockRejectedValue(new Error("offline")));
    failing.leave();
    await settle();
    expect(failing.withdrawn).toHaveBeenCalledTimes(1);
  });
});
