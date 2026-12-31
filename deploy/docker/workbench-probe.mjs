import { request } from "node:http";

const socketPath = "/run/polen-workbench/workbench.sock";
const tryTheSocket = `require("net").connect("${socketPath}").on("connect", () => process.exit(0)).on("error", (error) => { console.log(error.code); process.exit(3); })`;
const command = `id -u; id -G; node -e '${tryTheSocket}'`;

const call = request(
  { socketPath, path: "/run", method: "POST", headers: { "content-type": "application/json" } },
  (response) => {
    let text = "";
    response.setEncoding("utf8");
    response.on("data", (chunk) => {
      text += chunk;
    });
    response.on("end", () => {
      const events = text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const output = events
        .filter((event) => event.type === "output")
        .map((event) => event.data)
        .join("");
      const exit = events.find((event) => event.type === "exit");
      const [uid, groups] = output.trim().split("\n");
      process.stdout.write(output);
      const contained = uid === "1000" && groups === "1000" && output.includes("EACCES") && exit?.code === 3;
      if (!contained) process.stderr.write("an agent command reached the workbench socket or kept extra groups\n");
      process.exit(contained ? 0 : 1);
    });
  },
);
call.end(JSON.stringify({ command, cwd: "/work" }));
