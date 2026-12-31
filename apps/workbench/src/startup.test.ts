import { describe, expect, it } from "vitest";
import { agentInvocation, setprivPath } from "./server.ts";
import { StartupError, startupPlan } from "./startup.ts";

const privileged = {
  POLEN_AGENT_UID: "1000",
  POLEN_AGENT_GID: "1000",
  POLEN_SOCKET_GID: "2000",
  HOME: "/work/.home",
};

describe("workbench startup", () => {
  it("drops the agent to its own user and gives the socket to the engine's group when it starts as root", () => {
    expect(startupPlan(privileged, 0)).toEqual({
      socketPath: "/run/polen-workbench/workbench.sock",
      root: "/work",
      agent: { uid: 1000, gid: 1000 },
      socketGid: 2000,
      home: "/work/.home",
    });
  });

  it("refuses to run the agent's commands as root", () => {
    expect(() => startupPlan({ POLEN_SOCKET_GID: "2000" }, 0)).toThrow(StartupError);
    expect(() => startupPlan({ POLEN_AGENT_UID: "1000", POLEN_AGENT_GID: "1000" }, 0)).toThrow(StartupError);
    expect(() => startupPlan({ ...privileged, POLEN_AGENT_UID: "0" }, 0)).toThrow();
    expect(() => startupPlan({ ...privileged, POLEN_AGENT_GID: "root" }, 0)).toThrow();
  });

  it("changes no user when it does not start as root", () => {
    expect(startupPlan(privileged, 1000)).toMatchObject({ agent: null, socketGid: null });
    expect(startupPlan({ HOME: "/home/someone" }, 1000).home).toBeNull();
  });

  it("starts every agent process through setpriv by its full path, without extra groups", () => {
    expect(agentInvocation(null, "/bin/sh", ["-c", "true"])).toEqual(["/bin/sh", ["-c", "true"]]);
    expect(agentInvocation({ uid: 1000, gid: 1000 }, "git", ["status"])).toEqual([
      setprivPath,
      ["--reuid", "1000", "--regid", "1000", "--clear-groups", "--no-new-privs", "--", "git", "status"],
    ]);
    expect(setprivPath).toBe("/usr/bin/setpriv");
  });
});
