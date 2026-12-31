import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PersonAvatar, avatarInitials } from "./person-avatar.tsx";

describe("PersonAvatar", () => {
  it("shows the person's photo when there is one", () => {
    const html = renderToStaticMarkup(
      <PersonAvatar seed="person_iara" name="Iara Teles" picture="https://lh3.googleusercontent.com/a/photo" />,
    );
    expect(html).toContain('src="https://lh3.googleusercontent.com/a/photo"');
    expect(html).toContain('referrerPolicy="no-referrer"');
  });

  it("shows the initials until the drawing is ready when there is no photo", () => {
    const html = renderToStaticMarkup(<PersonAvatar seed="person_iara" name="Iara Teles" />);
    expect(html).toContain(">IT<");
    expect(html).not.toContain("<img");
  });

  it("shows only the initials while the person's Drive id is not known yet", () => {
    const html = renderToStaticMarkup(<PersonAvatar seed={null} name="Iara Teles" />);
    expect(html).toContain(">IT<");
    expect(html).not.toContain("<img");
  });

  it("reads initials from a name or an e-mail", () => {
    expect(avatarInitials("Iara Teles")).toBe("IT");
    expect(avatarInitials("bruno.lima@northwind.example")).toBe("BL");
    expect(avatarInitials("")).toBe("?");
  });
});
