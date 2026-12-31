import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import { HeadedOnPhone, PlainScreen } from "./plain-screen.tsx";

const screens = vi.hoisted(() => ({ phone: true }));

vi.mock("./phone-screens.ts", async (original) => ({
  ...(await original<object>()),
  usePhoneScreens: () => screens.phone,
}));

afterEach(() => {
  screens.phone = true;
});

const render = (page: ReactNode) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <I18nProvider locale="en">{page}</I18nProvider>
    </MemoryRouter>,
  );

describe("a screen of the computer opened on the phone", () => {
  it("gets its name and the way back on top", () => {
    const html = render(
      <PlainScreen title="Create an image" className="image-main">
        <p>What to draw</p>
      </PlainScreen>,
    );
    expect(html).toContain('<main class="main image-main ph-plain">');
    expect(html).toContain('aria-label="Back"');
    expect(html).toContain('<span class="ph-plain-title ph-cut">Create an image</span>');
  });

  it("keeps the way back while it loads", () => {
    expect(render(<HeadedOnPhone title="Talk">Loading</HeadedOnPhone>)).toContain('aria-label="Back"');
  });

  it("changes nothing on the computer", () => {
    screens.phone = false;
    expect(render(<PlainScreen title="Talk">Here</PlainScreen>)).toBe('<main class="main">Here</main>');
    expect(render(<HeadedOnPhone title="Talk">Loading</HeadedOnPhone>)).toBe("Loading");
  });
});
