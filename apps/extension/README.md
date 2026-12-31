# Pólen browser extension

The Chrome extension published as Pólen in the Chrome Web Store, id `fjkncjpmpfaokcpogiilmnacmakkbmka`. It puts the "Call Pólen" button in Google Meet, lets a Pólen server drive tabs of its own after the person allows it, and connects to a local Canopy daemon (`@arvoretech/canopy`) through the native messaging host `com.arvoretech.canopy`.

The files in `src/` ship as they are, with no bundler. `src/lib` holds browser copies of Canopy daemon modules; keep them in step with the npm version the engine uses.

| Command                                         | What it does                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm --filter @polen/extension test`           | Runs the tests against a fake `chrome` API                                 |
| `pnpm --filter @polen/extension build`          | Writes `dist/polen-extension-<version>.zip` for the store                  |
| `pnpm --filter @polen/extension build:unpacked` | Writes `dist/polen-extension/`, which loads under the store id             |
| `node apps/extension/scripts/demo-server.mjs`   | Serves a fake meetings route on `127.0.0.1:4680` to see every button state |

`store/listing.md` has the store texts, the permission justifications and the steps to publish a version. `store/en` and `store/pt_BR` have the listing images.
