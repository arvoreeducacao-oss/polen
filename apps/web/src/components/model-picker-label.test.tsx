import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import { keys } from "../lib/queries.ts";
import { ModelPicker } from "./model-picker.tsx";

const model = { connectionId: "con_1", modelId: "northwind-1", label: "Northwind 1", efforts: [] };

function render(models: unknown[] | undefined): string {
  const client = new QueryClient();
  if (models) client.setQueryData(keys.models, { models, connections: [] });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <I18nProvider locale="en">
        <ModelPicker value={{ model: null, effort: null, compareWith: null }} onChange={() => undefined} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("the model button before a model is chosen", () => {
  it("asks to connect an AI only when there is no model at all", () => {
    expect(render([])).toContain("No models");
  });

  it("waits while the models or the choice have not arrived, as when the server does not answer", () => {
    for (const html of [render(undefined), render([model])]) {
      expect(html).toContain("model-label-skeleton");
      expect(html).not.toContain("No models");
    }
  });
});
