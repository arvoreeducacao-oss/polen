# Design

How the interface looks and moves. The tokens live in `apps/web/src/styles/polen.css`.

## Identity

- Honey (`--accent`) fills the main action of a screen and small live marks. Text never sits in honey on a light surface: honey-colored text uses `--accent-text`, and text on a honey fill uses `--accent-ink`.
- The sidebar sits on the page background (`--bg` outside the frame). Every screen sits in one sheet (`--surface`) with large rounded corners and a thin line. Inside the sheet, `--bg` is the sheet itself; use `--well` for a recessed fill such as a search field or a table header.
- Flat, no volume: buttons, cards and the selected menu item have no drop shadow. A selected item gets the sheet color and a thin line. Shadows stay for things that float, like menus, dialogs and notices.
- Menu icons are Phosphor `bold` outlines, never `fill`.
- Figtree for text, JetBrains Mono for shortcuts and code. The logo is the Rastro seal (`RastroSeal`).
- Every icon of the app (web, phone, desktop) and every page the gateway serves on its own (computer starting, sign-in refused, consent) shows the seal. While the computer starts, the Rastro draws itself in the seal above a honey bar, with one short title and one line.
- Asking for something on the phone (install, notifications) is a bottom sheet with the seal, a title, one line and two buttons, never a full screen of text.
- An icon on a tile sits on a neutral fill (`--well`), or on its file type color in the Drive and in search. Honey behind an icon means the thing is on or selected, never decoration.
- A search match is marked by weight and ink (`.search-hit`), never by a honey fill.
- The home writing box is the one place where the composer floats: 26px corners, a soft shadow instead of a line, 38px round controls and a 52 by 40 honey voice button. The home shortcuts sit as outline pills in a `--well` tray tucked under it. On a phone it stays the docked composer.

## Motion

- Durations: `--dur-fast` (120ms) for hover, press and small state changes, `--dur-base` (200ms) for menus, fades and icons, `--dur-slow` (320ms) for panels, the drawer, the sidebar and anything that changes height.
- Easing: `--ease-out` for things that enter or follow the pointer, `--ease-in-out` for loops, `--ease-spring` for small elements that pop, like a status icon or a chip.
- Prefer CSS transitions. Animate `opacity` and `transform` when you can; animate height only where the element is measured, as `Collapse` does.
- Every animation has a `prefers-reduced-motion` fallback: the tokens drop to 0ms and loops stop.

## Type

- No italics. A muted, pending or secondary state uses a muted color (`--muted`, `--faint`) or a lighter weight. Italics stay only where the content itself is italic, such as Markdown emphasis or a cell the person formatted.

## Interaction states

- Every button, row and card has a hover, a press and a `:focus-visible` state.
- Buttons scale down slightly on press; rows darken. Clickable cards darken their line on hover; they do not lift.
- Screens and panels that load show skeletons in the shape of the content instead of a spinner with text.

## Presentations

- A deck Pólen makes starts in Pólen's own look unless the person or the company's brand asks for another: a warm white page, dark ink, soft gray cards with large rounded corners, no shadows, Figtree with emphasis carried by weight, and JetBrains Mono only for step numbers and figures.
- Honey fills only the one thing to see first on a slide. Honey-colored text on a light page uses the accent-text color.
- The model reads this look as the default in `apps/engine/src/areas/work/design/design-guide.ts` (`slideDefaultLook` and the reference deck). The editable PowerPoint's default `moss` theme and its dark `graphite` theme use the same colors in `apps/web/src/screens/slides/themes.ts`.

## Provider and connector logos

- Pólen's own logos come from [Simple Icons](https://simpleicons.org) (CC0). The OpenAI logo, which Simple Icons does not carry, comes from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT, copyright LobeHub). These are drawn in one neutral color that follows the text color, so they work in light and dark.
- A connector's logo comes from the first of these that exists: Pólen's own logo for it (found by the connector's catalog id, then by its server address, then by its name), the icon the MCP server declares when it connects (`serverInfo.icons`), the favicon of the server's site, and last the monogram.
- A server's own icon and a site favicon keep their own colors. They show at about 14px inside the same 22px neutral tile as a Pólen logo or a monogram, so a row does not move when one is missing. The engine fetches them, only from public https addresses, and the page shows them only through `<img>`.
- Logos only identify the provider or the connected app. They do not imply a partnership or an endorsement.
- A provider or connector without an icon shows its monogram on a neutral tile.

## Third-party notices

The OpenAI logo path in `apps/web/src/components/provider-icons.ts` comes from Lobe Icons:

```text
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
