import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { roomUserOf } from "../../screens/work/editable/document/document-room.ts";
import { WritingTop } from "./writing-top.tsx";

const writing = { done: () => undefined };

function render(people: Parameters<typeof WritingTop>[0]["people"]): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale="en">
        <WritingTop writing={writing} state="Saved" people={people} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("the top of a document while someone writes", () => {
  it("says it is saved and closes the keyboard", () => {
    const alone = render([]);
    expect(alone).toContain("Saved");
    expect(alone).toContain("Done");
  });

  it("says who else is there", () => {
    const together = render([roomUserOf("person_caio", "Caio Prado")]);
    expect(together).toContain("Caio Prado is here");
    expect(together).not.toContain("Saved");
  });
});
