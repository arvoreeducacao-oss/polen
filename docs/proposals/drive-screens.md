# Proposal: Screens files in the Drive

Status: accepted, being built. Part of the company Drive (`docs/proposals/drive.md`).

## Why

A product team draws its screens on a shared canvas: every screen with its versions, one of them official, proposals that people review and approve, comments pinned to a piece of a screen, and agents that wake up when someone mentions them. Today that canvas lives in a separate app with its own storage, its own products and its own sign-in. Moving it into the Drive gives it the Drive's folders, roles, search, audit and company sign-in, and removes the second place where screens live.

## Shape

- **A project is a folder.** Nothing new: an ordinary Drive folder, with the Drive's grants.
- **A canvas is a Screens file** (item kind `screens`). It can live in any folder, and a folder can hold several, for example one for the student app and one for the teacher app. Whoever can open the file sees its screens; the usual roles apply (viewers look, commenters comment, editors draw and approve).
- **Inside the file, each screen keeps its own versions.** Versions are append only and numbered per screen, so two people or two agents drawing different screens never conflict, and two drawing the same screen each get their own version. One version of each screen is marked official: it is what the product shows today.
- **A proposal reads as a copy of the file, with a status.** It is a Screens item of its own, inside the file (`parent_id` is the file), so it inherits the file's access and goes wherever the file goes. It shows every official screen of the file, plus the versions and new screens drawn in it. Its status is the Drive's status (`draft`, `in-review`, `decided`, `delivered`, `closed`, the same as a page).
- **Approving merges.** Approving a proposal, or one screen of it, marks that screen's latest version in the proposal as official in the file, and a screen born in the proposal joins the file's official screens. A screen that `replaces` another archives the one it replaces. When every screen of the proposal is approved, the proposal moves to `delivered`.
- **Archiving keeps the copy.** Archiving a proposal moves it to `closed`. Its versions stay in each screen's history and the proposal stays readable.

Nothing is copied on disk when a proposal opens: the proposal is the file's official screens plus its own versions, read together. This keeps a proposal cheap on a file with hundreds of screens, and keeps every screen's version numbers stable, so links to a version never break.

## Data

| Table              | Holds                                                                                                                                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `screens_files`    | One row per Screens item: `item_id`, `proposal_of` (the file, for a proposal; `NULL` for a file), the shared `head_html` added around every screen, the next screen number.                                                                                                                                   |
| `screens`          | One row per screen of a file: a stable `key` (unique in the file), `number`, `name`, `section`, `position` in the section, `route`, `variant_of` and `replaces` (keys of other screens), `official_version`, `latest_version`, `born_in` (the proposal that created it, until it is approved), `archived_at`. |
| `screen_versions`  | `screen_id`, `number`, `proposal_id` (the proposal it was drawn in, or `NULL`), the HTML and the screenshot as content-addressed blobs, `width`, `height`, the part versions it was drawn with, author, `made_by`, `created_at`.                                                                              |
| `screen_approvals` | Which screen of which proposal was approved, at which version, by whom, with the reason.                                                                                                                                                                                                                      |

Blobs are the Drive's own (`blobs`, content addressed). A screen version keeps its blobs alive the same way an item version does, so the orphan cleanup never deletes them, and purging a trashed file removes its screens and versions with it.

## Rules

- Only editors draw, approve, archive and change a board. Commenters comment, add notes and stickies, and change or remove only the stickies they added; an editor changes anyone's. Viewers look.
- A version is drawn in a proposal or straight in the file. A version drawn straight in the file is never official until an editor marks it.
- A closed proposal takes no new versions. A proposal reopens only through the status rules of the Drive (`reopen`).
- Undoing an approval (`POST /screens-files/:proposal/reopen`, for the whole proposal or one screen) puts back the official version each screen had before, brings back a screen it had replaced, and returns the proposal to review. An archived proposal comes back to review with `POST /screens-files/:proposal/restore`.
- The latest version of a screen, drawn in a proposal, not official and without comments, can be amended in place (`amend` when drawing), so a broken try does not stay in the history. Its picture is drawn again.
- A comment can carry up to four pictures (PNG, JPEG, WebP or GIF, 5 MB each) that its author uploaded as blobs; deleting the comment drops them. Only the author edits a comment's text, and the edit keeps the time it happened. In the canvas a person is mentioned by the part of their e-mail before the `@`, and a mention notifies them like any Drive mention.
- An official screen keeps the part versions it was approved with. When a part gets a newer version, the screen waits (`outdated` in the overview) until an editor updates it (`POST .../screens/:key/parts/update`, when the change is live) or keeps its versions (`.../parts/keep`). Pasted copies of a part's HTML in the official and latest versions can be turned into links to the part (`POST .../parts/:name/link`, with a dry run), without changing how a screen looks.
- A screen or part whose HTML is bigger than a request (a page captured from the running product can take several megabytes) is uploaded first as a blob by the same person, up to 24 MB, and drawn with `htmlBlob` instead of `html`. The engine does this on its own for edits made in the canvas.
- The file is the unit of access. A proposal cannot be shared apart from its file.
- Every write is recorded in the audit log: `screen.created`, `screen.version_added`, `screen.amended`, `screen.official_set`, `screen.archived`, `proposal.approved`, `proposal.archived`, `proposal.reopened`, `proposal.restored`.

## Viewer

The Screens file opens in the canvas viewer of the canvas app (MIT licensed), not in a new canvas. The viewer is plain ES modules that find their data through one base address (`<meta name="screenbook-base">`) and call `${base}/api/...`.

- The Drive answers that API for one file under `/drive/api/screens-files/:id/viewer/api/*`: the overview (sections, screens, versions, proposals, comments, parts, links), a screen version composed with the file's `head_html` and parts, its screenshot, comments, approve and archive. It reads the same tables as the routes above and checks access the same way.
- The engine forwards `/api/drive/screens-files/:id/viewer/*` as it forwards every Drive call, signed, and serves both canvas viewers at `/screens-viewer/` straight from the canvas app's package (`@arvoreeducacao/screenbook`, its `host.js`), choosing the current or the classic one by the same `screenbook_viewer` cookie as the canvas app; the Drive adds only its own fonts and three host scripts (`apps/web/public/screens-viewer-host/`). `drive-fetch.js` adds the request header to the viewer's writes and, when a comment's send gets no answer or a failed one, looks for the comment in the screen's list and answers the viewer with it, so a saved comment always leaves the sending state; after 75 s with nothing saved it fails, and the viewer offers to try again. `live-stream.js` opens the live channel again, with a growing wait up to 30 s, when the browser gives up on it or it stays quiet for 45 s. `own-face.js` keeps the person's own face from signing them out inside the frame, since the sign-out address is the app's page, which refuses to be framed.
- The item page shows the viewer in a sandboxed frame. Features with no Drive counterpart yet (live cursors, the built-in AI chat, public links) are off in the frame.

## Pictures

Every screen version gets a screenshot and a thumbnail, so the canvas shows real pictures and agents without a browser can check what they drew.

- The renderer is a separate service (`apps/drive/src/render-main.ts`, the `render` deployment in the Helm chart) that runs from the Drive image with headless Chromium. It holds no secret and no service account token, takes requests only from the Drive pods, and may reach only port 443 on public addresses.
- Inside the renderer every page gets a Content Security Policy before its own markup (`connect-src 'none'`, no frames, no workers, inline scripts only) and every request is checked: only stylesheets, fonts and images over `https:`, plus `data:` and `blob:`, go out. WebRTC is off.
- The Drive draws a version the first time someone asks for its picture (`GET .../versions/:n/shot` or `/thumb`) and keeps the PNG and a 640 px WebP thumbnail as blobs on the version. The version also keeps a key made of the file's head and the part versions it shows; when the head changes, or a part changes for a version that follows the latest parts, the next request draws it again. Pictures that came with the version (the import) keep serving, and their thumbnail is made from them.
- A failing render is not tried again for five minutes. Without a renderer (`POLEN_DRIVE_RENDER_URL` or `POLEN_DRIVE_CHROMIUM` unset), the Drive serves only stored pictures and the viewer draws the screen live in the card.
- The MCP tools return the picture: `screens_write_screen` after drawing, `screens_read_screen` with the screen, and `screens_screenshot` at the version's size, at phone width (`mobile`) or the whole page (`fullPage`), with the fonts that did not load.

- The renderer also measures a screen for `screens_inspect_screen` (tokens, colors, type scale, piece boxes, or one piece's computed styles), and `screens_find_screens` ranks the screens of a file by the words of their name, route, pieces and text, or by how close they are to another screen.

## Import from the canvas app

The canvas app keeps one folder per product in its store: `project.json` (sections and their order), `screens/<id>/meta.json` with `v<N>.html` and `v<N>.png`, `proposals/<id>/proposal.json`, `comments/<screen>.jsonl`, `parts/<id>/`, `flows.json` and `stickies.json`. The importer reads that store and never writes to it.

- **Dry run first.** `node apps/drive/src/screenbook-import/cli.ts --store <dir:path|s3://bucket/prefix> [--product name] [--out report.json]` reads every product and prints, per product, the screens, official screens, versions, proposals, comments and bytes to copy, plus every author and every thing it cannot carry. It writes nothing anywhere except the optional local report.
- **Rehearsal.** `node apps/drive/src/screenbook-import/rehearse.ts --store <...> [--product name] [--authors map.json]` imports into an in-memory Drive and prints planned against imported counts.
- **The real run.** Inside the Drive's own container, with its configuration, `node apps/drive/src/screenbook-import/run.ts --store <...> --as <email> (--parent <folderId> | --team-folder <title> --group <groupId>) [--product name] [--authors map.json] [--map out.json]` imports each product in its own transaction (into a folder, or into a team folder it creates once and opens to the whole company as editors), replaces a product imported before (its folder, file and proposals) with a fresh copy, so a last run catches what changed since the first, and keeps going when one fails. `--map` writes, from the database, which file and proposals each product became; it also runs on its own.
- **One product, one folder, one Screens file.** Each product becomes a folder named after it with one Screens file inside. People split a file in two later (student app and teacher app) by moving screens.
- **Same numbers.** Screen numbers are computed the way the canvas app computes them (by the time of the first version, then the id) and stored, so they never move again. Version numbers and proposal ids stay as they are.
- **Status.** An open proposal arrives `in-review`, an approved one `delivered`, an archived one `closed`. Approvals keep who approved, when and why.
- **Authors.** People are matched to Drive people by a map from canvas login to company e-mail. An agent handle becomes the company agent that drew it, as `made_by: ai`. Anything the map does not cover is reported by the dry run and kept as the original name next to the importer's own identity.
- **Old links.** The importer records, per product and proposal, which Drive item it became. The canvas app's address then answers each old link (`/<product>/?proposal=<id>#<screen>/v<N>`) with a redirect to the same file, proposal, screen and version in the Drive.

## Plan, in small PRs

1. This document, the shared schemas, and the Screens file in `apps/drive`: screens, versions and the official version.
2. Proposals: open, draw in, approve, archive, with the Drive's status.
3. Shared parts, links between screens and notes beside a screen.
4. Comments pinned to a piece of a screen, and the list of mentions waiting for an answer, for people and agents.
5. The engine proxy and the Screens viewer in the web app, reusing the canvas viewer.
6. The importer from the canvas app's store, with a dry run, and a way for old canvas links to land on the new file.
