import { describe, expect, it } from "vitest";
import type { MyEmailNotifications } from "@polen/shared";
import { withChange } from "./email-notifications.tsx";

const saved: MyEmailNotifications = {
  email: "iara@northwind.example.com",
  available: true,
  choices: { shared: true, comments: true, spend: true, devices: true },
  locale: null,
};

describe("e-mail choices", () => {
  it("change one switch and keep the others and the language", () => {
    expect(withChange(saved, { spend: false })).toEqual({
      ...saved,
      choices: { shared: true, comments: true, spend: false, devices: true },
    });
  });

  it("remember the language without touching the switches", () => {
    expect(withChange(saved, { locale: "pt-BR" })).toEqual({ ...saved, locale: "pt-BR" });
  });
});
