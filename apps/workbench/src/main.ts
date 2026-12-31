import "./legacy-environment.ts";
import { createWorkbenchServer } from "./server.ts";
import { prepareFolders, protectSocket, startupPlan } from "./startup.ts";

const plan = startupPlan(process.env, process.getuid?.() ?? null);
prepareFolders(plan);

const server = createWorkbenchServer({ root: plan.root, agent: plan.agent });
server.listen(plan.socketPath, () => {
  protectSocket(plan);
  process.stdout.write(`Workbench is listening on ${plan.socketPath} for ${plan.root}\n`);
});

const shutdown = () => {
  server.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
