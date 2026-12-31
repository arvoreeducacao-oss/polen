import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type ModelStep = { text: string } | { call: { name: string; input: Record<string, unknown> } };

export type TestModel = { baseUrl: string; close: () => Promise<void> };

type ChatRequest = { tools?: unknown[]; messages?: { role: string }[] };

export async function startTestModel(steps: ModelStep[]): Promise<TestModel> {
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
    });
    request.on("end", () => {
      const body = JSON.parse(raw || "{}") as ChatRequest;
      const answered = (body.messages ?? []).filter((message) => message.role === "tool").length;
      const step: ModelStep = body.tools?.length ? (steps[answered] ?? { text: "Done." }) : { text: "Northwind notes" };
      response.writeHead(200, { "content-type": "text/event-stream" });
      const send = (delta: Record<string, unknown>, finish: string | null) =>
        response.write(
          `data: ${JSON.stringify({
            id: `chunk_${answered}`,
            object: "chat.completion.chunk",
            created: 0,
            model: "test-model",
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`,
        );
      if ("call" in step) {
        send(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: `call_${answered}`,
                type: "function",
                function: { name: step.call.name, arguments: JSON.stringify(step.call.input) },
              },
            ],
          },
          null,
        );
        send({}, "tool_calls");
      } else {
        send({ role: "assistant", content: step.text }, null);
        send({}, "stop");
      }
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
