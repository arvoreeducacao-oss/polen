# Vendored packages

## xlsx-0.20.3.tgz

SheetJS Community Edition 0.20.3, Apache-2.0, as published at `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. The copy on the npm registry stops at 0.18.5, which has known advisories, so the web app installs this file instead.

SheetJS does not publish a checksum for the tarball. SHA-256 of this file:

```
8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8
```

`pnpm-lock.yaml` records its SHA-512 integrity, so an install fails if the file changes. To update, download the new version from the CDN, replace the file, change the version in `apps/web/package.json` and run `pnpm install`.

## Screen measuring script (`apps/drive/src/screen-inspect/read-page.txt`)

The function the screen renderer runs inside a page to measure a screen for `screens_inspect_screen`: the tokens it uses, its colors and type scale, every `data-el` piece with its box, or one piece's computed styles and rules. It comes from the same canvas app as the viewer, under the same terms, unchanged, and is kept as text because it runs in the browser, not in Node.

## Screens viewer fonts (`apps/web/public/screens-viewer-host/fonts/`)

The Latin variable files of `@fontsource-variable/geist`, `@fontsource-variable/geist-mono` and `@fontsource-variable/bricolage-grotesque`, which the web app already depends on, under the SIL Open Font License 1.1. The canvas viewer asks for these families from an outside font host; `fonts.css` serves them from the app instead, so the viewer loads nothing from outside.
