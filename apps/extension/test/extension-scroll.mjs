import assert from "node:assert/strict";
import { test } from "node:test";
import { Controller } from "../src/lib/core.js";

function backgroundTab({ height = 5000 } = {}) {
  const page = { x: 0, y: 0, smoothCalls: 0 };
  const transport = {
    async send(_ref, method, params) {
      if (method !== "Runtime.evaluate") return {};
      const { expression } = params;
      if (expression === "JSON.stringify([scrollX, scrollY])")
        return { result: { value: JSON.stringify([page.x, page.y]) } };
      const scroll = expression.match(/scrollBy\(\{ top: (-?\d+), left: (-?\d+), behavior: '(\w+)' \}\)/);
      if (scroll) {
        if (scroll[3] === "smooth") page.smoothCalls += 1;
        else page.y = Math.max(0, Math.min(height, page.y + Number(scroll[1])));
      }
      return { result: { value: undefined } };
    },
  };
  const controller = new Controller(null);
  controller.tabs.set("t1", {
    id: "t1",
    ref: {},
    transport,
    session: "s",
    label: "test",
    steps: 0,
    title: "",
    url: "",
  });
  return { controller, page };
}

test("a scroll in a background tab, where the smooth one is dropped, still moves the page", async () => {
  const { controller, page } = backgroundTab();
  const result = await controller.act("t1", { action: "scroll", dy: 300 });
  assert.equal(page.smoothCalls, 1);
  assert.deepEqual(result, { scrolled: true, at: [0, 300] });
});

test("a scroll that cannot move the page says so", async () => {
  const { controller } = backgroundTab({ height: 0 });
  const result = await controller.act("t1", { action: "scroll", dy: 300 });
  assert.equal(result.scrolled, false);
  assert.match(result.after, /NO CHANGE DETECTED/);
});
