# Proposal: the company Drive

Status: accepted, being built. The screens are in the design proposal, section "Pólen · drive".

## Why

Today every conversation, artifact and project lives in one person's engine, on their computer or in their cloud computer. A company that adopts Pólen wants a place it controls: folders, roles, one search over everything a person may see, an admin who decides who shares what, and no public links. That place cannot live in any one engine, because engines go offline and belong to one person. It has to be a shared service that every engine talks to.

## Rules

1. **Saving moves the item into the Drive.** It is the same item, not a copy. Changing it changes the Drive item, and the Drive keeps every version.
2. **A shared conversation is read only.** Only its owner keeps it going. "Continue in my Pólen" makes a copy that runs on the reader's own AI, so no one ever runs a turn on someone else's plan or key.
3. **Everything in the Drive belongs to the company.** A person owns an item while they work there. When they leave, their items pass to their manager after 14 days and shared access stays. Team folders never have a person as owner.
4. **Only people and groups of the company.** There is no outside sharing, no guest access and no public link. The server refuses any principal that is not a person or group of the company, or the whole company.

## Shape

```
browser ──► person's engine ──signed call──► drive service ──► Postgres
            (desktop or cloud computer)          │       └──► object storage (private bucket)
                                                 └── reads people, groups and devices from the gateway
```

- **Drive service**: a new app, `apps/drive` (Hono, Postgres, any S3 compatible store). One deployment per company, next to the gateway, behind the same domain (for example `polen.northwind.example.com/drive`).
- **The engine is the client of the interface.** The browser never calls the Drive. The interface calls `/api/drive/*` on its own engine, which signs the call and forwards it. This holds for the desktop and for the cloud computer alike. Other AI tools reach the Drive only through its MCP server, signed in as a person (see "Other clients: the MCP server").
- **The Drive is the source of truth for saved items.** The engine keeps a pointer and a cache. The item opens while the owner's computer is off, and the company keeps it when the owner leaves.

## Data

| Table                               | Holds                                                                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `people`, `groups`, `group_members` | People come from the gateway, which only signs in the company's domains. People, groups, members and admins are a copy of the organization service's directory, read from its signed feed. |
| `devices`                           | One row per engine allowed to call the Drive: `cloud` (computer name) or `desktop` (Ed25519 public key), owner, `revoked_at`.                                                              |
| `items`, `item_ancestors`           | Folders, conversations, artifacts, projects, files and pages in one tree, with a closure table for ancestor checks. Team folders are owned by the company, never by a person.              |
| `item_status_changes`               | Every status change of an item that carries a status: the new status and label, the one before, whether it was a reopen, who and when.                                                     |
| `versions`                          | Manifest (JSON validated by Zod) plus content-addressed blobs (`blobs/<sha256>`), author, number. `items.current_version` moves forward only.                                              |
| `grants`, `item_readers`            | Role (viewer, commenter, editor) per person or group on an item; `item_readers` is the expanded read list, rebuilt on every grant, move or group change.                                   |
| `comments`, `stars`, `recents`      | Per person.                                                                                                                                                                                |
| `artifact_shared_data`              | The shared data of an artifact: one JSON value per key, its size, who changed it last and when. It goes with the item when the item is purged.                                             |
| `chunks`                            | Extracted text per version, with a `tsvector` and a trigram index on titles.                                                                                                               |
| `policies`, `holds`                 | Admin settings: who may share, who creates team folders, retention, offline copy expiry, legal holds.                                                                                      |
| `audit_events`                      | Append only, hash chained. The service's database role has no `UPDATE` or `DELETE` on it.                                                                                                  |

Blobs are never served by signed URL. The Drive streams them after the permission check, so a leaked URL opens nothing.

## Identity: how an engine calls the Drive

Every call carries `x-polen-device`, signed over method, path, a hash of the body, time and a nonce. It reuses `packages/identity` from the gateway work, in the other direction.

- **Cloud computer.** The gateway gives each computer its own Drive key, derived from a Drive master key and the computer name, separate from the identity key it uses with the gateway. The computer signs Drive calls with it, and the Drive, which holds only the Drive master key, derives the same key to check them. A leaked Drive key cannot speak as a computer to the gateway. The person comes from the gateway: the Drive asks `GET /gateway/internal/principals/computer/<name>`, signed with a service key from the same Drive master key, caches the answer for a minute, treats `404` or a revoked computer as no owner, keeps the last answer while the gateway is down, and never trusts a person the engine names.
- **Desktop.** Settings → Company → Join. The app opens the gateway sign-in in the browser (authorization code with PKCE and a loopback redirect) and shows a short code that the sign-in page repeats. The engine creates an Ed25519 key pair, keeps the private key in its key store and sends the public key; the gateway registers the device for that person. From then on the desktop signs each Drive call with its Ed25519 key, as `{ kind: "desktop", computer, id }`, and sends it through `/gateway/drive/api/*`. The gateway checks that signature with the public key it keeps, refuses a removed desktop at once, and forwards the call re-signed with the Drive key of the desktop's computer, keeping the desktop's nonce, time and body digest. The Drive checks only that HMAC, takes the computer's owner as the person, and records which desktop acted, so it can revoke one desktop without touching the computer.
- **Revocation.** An admin removes a device, or the identity provider turns a person off. The Drive answers `device_revoked`; the engine wipes its Drive cache and shows the "left the Drive" screen. Items the person never saved to the Drive stay on their computer.

## Permissions, checked on the server

- The principal comes from the device signature: the person and their groups. Grants accept only people and groups that exist in `people` and `groups`.
- Effective role = the highest grant on the item or any ancestor. The owner is always an editor, and the owner of a folder is an editor of everything inside it. The access list shows each folder owner above the item as access that comes from that folder. Policy caps who may change grants.
- Conversations are an exception: whatever the grant, only the owner may append to one. Everyone else reads and comments.
- **The whole company.** A grant can name `{ kind: "company", id: "everyone" }` instead of a person or a group. It reaches every active person in the Drive's copy of the directory, so it covers people who sign in for the first time after the grant, and stops covering someone the moment the directory marks them inactive. There is no membership to keep: the check runs on every request, like the other grants. It inherits down folders like any grant, follows the same share policy, and is recorded as `item.shared` and `item.unshared` with `principalKind: "company"`. It sends no e-mail. The access list answers it apart, in `company` (role, how many people it reaches today, and the folder it comes from), and item lists mark it with `readers.company`. Items open to the company are found in search and read by the answer tools of everyone it reaches, but they do not fill "Shared with me".
- Every route calls `authorize(principal, item, action)` before touching a repository, and repository functions take the principal as an argument, so no query can skip the check. Search joins `item_readers` and never returns titles of items the person cannot open.
- Writes carry the version they were based on. If the item moved on, the Drive answers `409` with the newer version, and the interface shows both and lets the person pick.
- Admins are the people with the `admin` role in the organization directory the Drive copies. They manage policy, devices, holds and ownership transfers; groups belong to the organization service. They do not read content by default; a transfer is how an admin reaches a departed person's files, and it is logged.
- People who left: once a person has been inactive for 14 days, every item they own passes to their manager, as set in the organization directory and copied with its feed, when the manager is active, or else to the company's longest-standing active admin. Grants stay as they were, and each handover is recorded as `item.transferred`.
- My files, folder contents, Shared with me, team folders and the item itself carry `readers`: how many active people besides the owner can open the item, counting the folders above it and the members of groups, and up to three of them by name. Anyone who can open an item can already read its access list, so they see these names too. Search results leave it out.
- People in these lists, in the access list, in the share search, in comments and among the people one can mention carry `picture` when the directory has a photo for them: the `https` address from their last sign-in, copied from the organization feed. The Drive checks it again before answering and never fetches the image.
- Moving an item recomputes its readers. The interface asks first when the move changes who can see it. Such a move changes the item's access, so someone who does not own the item needs the right to share it: with `sharing` set to `owners`, only the owner can make it, and anyone else gets `403 forbidden`. A move that keeps the same people able to see the item needs only edit access.

## Company agents

A company agent configured in the organization service gets its own identity in the Drive. It is not a person: it receives access folder by folder, never more than the person who configured it, and everything it does is recorded as that agent on behalf of that person.

- **Who it is.** The Drive copies the company's agents from `GET /org/internal/agents` (signed as the `drive` service) every 30 seconds: id, address in the agents' domain, name, whether it is active, its Drive folder, and its person: whoever chose that folder, or the person who created the agent while it has none. They become rows in `people` marked `is_agent`, with `agent_configured_by` pointing to that person and `agent_folder_id` to the folder. An agent missing from the list, paused, or whose person left stops being answered at once.
- **How it calls.** An agent runs on a computer of its own and signs calls like any computer. The Drive admits it only when the computer's owner is an agent subject (`agent:<id>`) with an address in `POLEN_DRIVE_AGENTS_DOMAIN`, and that agent is in its copy. It never creates an agent from a call.
- **Access, one folder, read only.** An agent's owner, editor or a company admin chooses one folder for it on the agent's page (`PUT .../agents/:id/drive-folder` in the organization service). The agent is a `viewer` of that folder and everything inside it, and of nothing else, and only when the folder is a team folder or inside one, so a person's own files never reach an agent. On every call its role is the lower of `viewer` and what its person can do on the item, so when the person loses access, the agent loses it. Grants never name an agent (`400`), the sharing directory never lists one, and company-wide and group grants never reach one.
- **What it cannot do.** An agent owns nothing and only reads, so it cannot create, save a version, comment, share, ask for access, move, trash or restore, create team folders or reach the admin routes. It is never mentioned, notified by e-mail or counted as a person.
- **Audit.** Every event an agent causes carries `agent: true` and `onBehalfOf` with its person's address.

## Policy

One policy for the whole Drive, read and changed by admins through `GET` and `PUT /admin/policy` (`DrivePolicy` in `@polen/shared`). A `PUT` carries the whole policy and returns the saved one; the last write wins, and every real change is recorded as `policy.changed`.

| Field             | Values                           | Meaning                                                                                                                                        |
| ----------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `sharing`         | `editors` (default), `owners`    | Who may change access to an item they do not own, by sharing it or by moving it. Owners, and editors of team folders, can always share.        |
| `teamFolders`     | `admins` (default), `everyone`   | Who may create team folders.                                                                                                                   |
| `trashDays`       | 1 to 365, default 30             | How long a trashed item stays before it is deleted.                                                                                            |
| `offlineCopyDays` | 1 to 365, default 30, or `null`  | How long an engine may keep a copy of a Drive item. `null` turns offline copies off: engines keep none.                                        |
| `aiReadsDrive`    | `true` (default), `false`        | Whether each person's AI may search and read the Drive through the answer routes.                                                              |
| `appWrites`       | `ask` (default), `allow`, `deny` | Whether another AI tool connected through the MCP server may save as the person: ask the person each time, save without asking, or never save. |

Every field applies today.

## Trash

- Only the owner moves an item to the trash, one item or a selection at a time (`POST /trash`). A folder goes with everything inside it, and while it is in the trash nobody it was shared with can open, list or search any of it.
- Items other people own inside a trashed folder do not go with it. They return to their owners' My files first, recorded as `item.moved` with the reason `trash`, so one person never deletes another person's work.
- `GET /trash` lists what the person trashed, newest first, with the company's `trashDays`. `POST /trash/:id/restore` brings an item back with everything that went with it. It returns to its folder when that folder is still there and the person can still add to it, and to My files otherwise.
- Every hour the Drive deletes for good what has been in the trash longer than `trashDays`: the items, their versions, grants and access requests. Each deletion is recorded as `item.purged` with the title, so the audit log stays readable after the item is gone. After that pass, the Drive deletes stored files that no version points to any more, up to 100 at a time: from its tables and from object storage, each recorded as `blob.purged` with the digest and size. A file is kept for 24 hours after its last upload, so a save in progress is never cut short. A file uploaded by a person under an active legal hold is kept, and held items are never purged, so nothing held loses its contents. Uploads and the cleanup take the same lock per file, so a file being uploaded again is never deleted halfway.

## Team folders

- A team folder is created for one group (`POST /folders` with `teamGroupId`, at the top only). It has no owner: the group gets editor access, and the person who created it gets editor access too when they are not in the group.
- Who may create one follows `teamFolders`: admins only by default, or everyone.
- `GET /team-folders` lists the team folders the person can open, and says whether they may create one. Each one, and a team folder read on its own, carries `teamName`: the name of the first group it was shared with, normally the group it was made for.
- The interface shows team folders first among the folders of the main Files view, next to the person's own, with the team's name and head count. There is no separate place for them.
- Editors of a team folder can share it whatever `sharing` says. A team folder always keeps at least one editor: a change that would leave none is refused with `last_editor`.
- A team folder cannot be moved into another folder. What people put inside it is theirs while they work there and passes to their manager when they leave, like everything else; the folder itself stays.

## Legal holds

- An admin puts a hold on a person or on a folder (`POST /admin/holds` with a name, an optional note and the target). A person hold covers everything the person owns, today and anything they create while it lasts. A folder hold covers everything inside the folder, including what is added later.
- A held item cannot go to the trash, be deleted by the trash cleanup or change owner, and an item cannot be taken out of a held folder. These attempts answer `409 held`. Opening, editing and sharing work as usual, and every version is kept. Moving the held folder itself, or adding items to it, is allowed.
- An item that is already in the trash when a hold starts stays there, can still be restored, and is skipped by the cleanup. When a person with a hold leaves, the handover to the manager skips their held items and moves the rest; once the hold is released, the next handover moves the remainder.
- An item may be under several holds and returns to the normal rules when the last one is released (`DELETE /admin/holds/:id`).
- Only the owner sees that an item is held (`held: true`), never the hold's name or note. Others only meet the refusal if they try to take the item out of a held folder.
- Admins find targets with `GET /admin/people?q=`, which includes people who left, and `GET /admin/folders?q=`, which returns folder titles, owners and paths. `GET /admin/holds/preview` counts what a hold would cover, and each hold reports `items` and `inTrash`. Holds are recorded as `hold.created` and `hold.released`.

## Offline copies

- `GET /client-policy` tells every person's engine the company's `offlineCopyDays`, nothing else of the policy.
- When the person opens a Drive item, the engine keeps a copy on that computer: the item, the version opened, and its files up to 10 MB each. Opening it again online refreshes the copy.
- When the Drive is out of reach, the engine serves those copies read only, marked with `offlineCopyOf` and the time they were kept, and `GET /api/drive/offline` lists what is available. Nothing can be saved to the Drive offline.
- A copy is kept for `offlineCopyDays` after it was last opened online, then dropped; an hourly pass removes what expired. An item the person can no longer open is dropped as soon as the Drive says so.
- When the company sets `offlineCopyDays` to `null`, or the device is removed from the Drive, the engine deletes every copy. The engine checks the policy at most every ten minutes, and keeps the last answer while the Drive is out of reach.

## Comments

- Anyone who can comment on an item (the owner, editors and commenters) adds a comment with `POST /items/:id/comments`; viewers read the thread with `GET /items/:id/comments`, which also says whether they may comment (`canComment`). People without access get `404`, as for the item itself.
- A comment is up to 4,000 characters and records the version it was made on. Threads are one level deep: a reply points to a top-level comment of the same item, never to another reply.
- On a conversation a top-level comment may anchor to a passage: the message id and the quoted text, up to 500 characters.
- On a page a top-level comment may anchor to a passage of one tab (`page`): the tab, the quoted text, up to 500 characters, and up to 32 characters of the text right before and after it, without spaces, which pick the right place when the quote appears more than once. The page preview carries a small script that reports the selection to the item page and draws the marks it is sent. It talks only to the window that framed it and never reaches the network. A passage that no longer matches the page keeps its quote in the comment and shows no mark.
- Other kinds take comments on the whole item only, except a Screens file, whose comments point to a screen.
- The author deletes their own comment and the owner deletes any (`DELETE /items/:id/comments/:commentId`). The text is erased at once. A deleted comment that still has replies stays in the thread as deleted, so the replies keep their place; one without replies leaves the list.
- Comments are recorded as `comment.added` and `comment.deleted`, with no text in the audit log. They go with the item when it is purged.
- A comment may name up to 20 people in `mentions`. The author of the comment answered and the people mentioned who can open the item get an e-mail from the organization service, unless they turned that kind off. Sharing does the same for the person or the group's members when they get access or a stronger role. The Drive posts these events to `POST /org/internal/notifications` after the change is saved, and a slow or absent organization service never fails the share or the comment.

## Shared data of an artifact

- An html or react artifact in the Drive can keep data that everyone who can open it reads and changes, for example the tickets of a team's support queue. It lives in the Drive, next to the item, because no single person's engine can hold data the whole team shares.
- The rule is the item's own: whoever can open the artifact, the owner, an editor, a commenter or a viewer, may read, write and remove its keys. Losing access to the item, a removed device, a person who left and an item in the trash all close the data at once, with the same answers as the item (`404`, or `401 device_revoked`). Only artifacts have shared data; any other kind answers `400 invalid`.
- Routes: `GET /items/:id/shared-data?prefix=` lists keys in order with their size, who changed each one last and when, and the bytes in use; `GET /items/:id/shared-data/:key` answers `{ entry }`, with `entry: null` for a key nobody wrote; `PUT /items/:id/shared-data/:key` with `{ value }` writes any JSON value; `DELETE /items/:id/shared-data/:key` answers `{ removed }`. The last write wins.
- A key is 1 to 128 characters of letters, digits and `.`, `_`, `:`, `-`, the same as an installed app's own data, except `.` and `..`. A value is up to 64 KB as JSON; a larger one answers `413 value_too_large`. An artifact holds up to 2,000 keys and 5 MB in all; a write past either answers `413 storage_full`, while changing a key that exists still works when the new value fits.
- The value is kept as JSON text, not `jsonb`, so the size check measures exactly what is kept and objects read back with their keys in the order they were written.
- Each write is recorded as `shared_data.set` with the key and the size, and each removal as `shared_data.removed` with the key, never the value.
- The engine forwards the person's calls from `/api/drive/items/:id/shared-data/*`, by Drive item, and from `/api/drive/artifacts/:artifactId/shared-data/*`, by a local artifact saved to the Drive, which answers `409 not_in_drive` when it was never saved. Without a company Drive both answer `409 not_connected`. An html or react artifact reaches this data as `window.polen.storage.shared`, in the chat preview, on the file page, in the installed app and on the Drive item page.

## Search and answers

- **Index.** Every 10 seconds the Drive indexes items whose title or current version changed since the last pass, into `search_documents`: the title, plus the text of conversation messages, of a project's description and instructions, and of small text files and artifacts (up to 1 MB; HTML keeps only its visible text, without scripts or styles). PDF and DOCX text comes later, in the same worker. Only one replica indexes at a time, behind an advisory lock.
- **Query.** `GET /search?q=` folds case and accents on both sides, matches every word as a prefix on the `simple` text configuration, and ranks with `ts_rank`, then by recency. Filters: `kind` (repeatable), `ownerId`, `folderId`, `modifiedAfter`, `modifiedBefore`, `limit` up to 50.
- **Permission.** The access check runs inside the query, so the result only ever holds items the person can open, and never titles or snippets of anything else. Trashed items are left out. Each result carries a snippet cut around the first match and the path of folders above it that the person can also open; the path stops at the first folder they cannot see.
- Semantic search is optional and later (pgvector with an embedding endpoint the admin configures). The Drive has no model of its own.
- The engine merges Drive results with its local search into one list.
- **Answers.** They run in the person's engine, with their own AI; the Drive never sends content to a model on its own. When the Drive is connected and `aiReadsDrive` is on, the engine offers two read-only tools, so no approval is asked: `drive_search` and `drive_read`. They call `/answers/search` and `/answers/items/:id`, which check the policy and the person's access on every call. `drive_read` returns the item's text in parts of 20,000 characters: a chat's messages, an artifact's or file's text, a project's instructions, or what a folder holds. Every read is recorded as `item.read_by_ai`. Each item the model reads becomes a `source` part that links to the item's page, where access is checked again. The engine asks `/answers/status` at most once a minute. A model that wants to save to the Drive calls a tool that goes through the approval gate, because it publishes.

## Edit in my Pólen

- A person who can edit a Drive artifact opens it in their own Pólen with `POST /api/drive/items/:id/edit`. The engine downloads the current version, creates a chat titled after the item with a local artifact holding that content, and links the artifact to the item at that version. If this computer already holds an artifact linked to the item, it opens that chat instead.
- From then on the artifact is an ordinary local artifact. The same sync that keeps saved artifacts current sends each new local version to the Drive as the next version, with the linked version as `baseVersion`.
- `GET /api/drive/edits/:artifactId` says where the edit stands: `saving` while a local version has not reached the Drive, `saved` with the Drive version, `conflict` when someone else saved first, or `failed` with the Drive's error. Asking while a version is waiting also schedules the sync, so versions made outside a chat turn go up too.
- Viewers and commenters cannot open an edit (`403 not_editable`). Only artifacts can be edited this way, and up to 10 MB.

## Saving on its own

- With the Drive connected, the engine saves every artifact, and every library file a chat or a project uses, to the person's root ("My files") through the same `DriveSaver` as "Save to Drive". Once linked, new versions follow through the sync above. Conversations go only when the person saves them.
- A pass runs after a finished turn, after an artifact changes, and shortly after a file is stored, debounced. It walks the artifacts and files with no `drive_links` row, oldest first, one at a time.
- Never sent: anything tied to an incognito chat or to a chat this computer no longer has (closed incognito chats are purged at start), files an artifact owns (an image artifact's file, the images an editable artifact embeds), files no chat or project uses yet, files copied in from a Drive chat, and records imported from another device.
- Backfill: the first start with the Drive walks everything that already exists. `drive_backfill` records when a pass ended with nothing left to retry, so later starts do not walk again. `drive_auto_saves` remembers what was skipped for good (`invalid`, too large, `not_saveable`, `not_found`) and what waits to retry with a growing delay; a retry runs on the next start, or as soon as the Drive answers after a pass stopped on three failures in a row.

## Other clients: the MCP server

Claude Code, Cursor, the Hive and any other MCP client reach the Drive through one MCP server, signed in with the company account. Every call acts as the person who signed in, with exactly that person's access: the same `selectItemWithAccess` check as the interface, the same `aiReadsDrive` policy, and every read recorded as `item.read_by_ai`, with the device `app:<grant>`.

- **Address.** The MCP server is `<public origin>/gateway/drive/mcp` (Streamable HTTP, stateless, JSON answers). The gateway forwards it to the Drive's `/drive/mcp` with only the `Authorization`, `Content-Type`, `Accept` and `Mcp-*` headers; cookies never reach the Drive, and nothing the Drive sets reaches the browser.
- **Discovery.** A call without a token answers `401` with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/gateway/drive/mcp"`. The authorization server is `<origin>/gateway/drive`, with its metadata at `/.well-known/oauth-authorization-server/gateway/drive` (RFC 8414) and the same document at the other paths clients try.
- **Registration.** `POST /gateway/drive/oauth/register` (RFC 7591) takes public clients only: no client secret, PKCE with S256 always, redirects to `https` or to `http` on `localhost`, `127.0.0.1` or `[::1]`. A loopback redirect matches on any port (RFC 8252). The name the client gives itself is shown on the consent page as the client's own claim. A client nobody signs in with is deleted after a day.
- **Consent.** `GET /gateway/drive/oauth/authorize` is a gateway page. It needs the person's gateway session, so it starts with the Google sign-in when there is none and comes back to the same request. The gateway asks the Drive to check the request (`POST /drive/internal/apps/authorize`, signed as the `gateway` service with a key derived from the Drive master key, carrying the signed-in person), and only then shows the page: the client's name, the account it will act as, and what it may do. Allow posts back to the gateway with a token sealed to the session and to the exact request; the gateway asks the Drive for a code and redirects. A request the Drive does not accept never redirects anywhere. Cancel redirects with `access_denied`.
- **Tokens.** `POST /gateway/drive/oauth/token` trades the code (once, within two minutes, with the PKCE verifier and the same redirect) for an access token of 15 minutes and, with `offline_access`, a refresh token of 30 days that rotates on every use. A code used twice, or a refresh token used after it was replaced, ends the whole sign-in. `POST /gateway/drive/oauth/revoke` ends it too. Tokens are random and kept only as SHA-256 hashes. A person who leaves, or who is outside the allowed domains, stops being answered at once.
- **Scopes.** `drive:read` (search, list, read, comments), `drive:write` and `offline_access`. Without `drive:read` the server answers `403`.
- **Tools.** `drive_whoami`, `drive_search`, `drive_list` (the person's own files, team folders and what was shared with them, or one folder), `drive_read` (in parts of 20,000 characters) and `drive_comments`. Each result carries the item's link, `<origin>/drive/i/<id>`, where access is checked again. With `drive:write` the server also offers `drive_create_folder`, `drive_create` (markdown or html become an artifact; text, csv or json a file), `drive_save_version` (the next version of a text artifact or file, on top of the `baseVersion` the tool read, or `409`), `drive_rename`, `drive_comment` (a reply, a design frame or a document table row; `@[full name]` mentions a person), `drive_edit_comment`, `drive_resolve_comment`, `drive_delete_comment`, and one edit tool per kind (`drive_document_edit`, `drive_spreadsheet_edit`, `drive_presentation_edit`, `drive_deck_edit`, `drive_board_edit`) that applies a list of operations to the file as it is now, after `drive_outline` shows the ids they take, and `drive_add_image` stores an image (base64, checked against its type) as one of the file's files, a room file when a room is open or a new version otherwise, answering with the `fileId` the edit tools place; `drive_document_edit` also takes `width` to make the page wide or normal. A version saved this way is recorded as made by AI, with the app's name as the model.
- **Write gate, on the server.** The person's own engine asks before its AI saves; an outside tool cannot be trusted to ask, so the Drive decides every save that comes through the MCP server, before touching anything, in this order: the person's own access (an outside tool never saves past it); the scope `drive:write`; the company's `appWrites` (`deny` refuses, `allow` saves); a standing "always allow" the person gave this app; and otherwise an approval. The tool answers with a link, `<origin>/gateway/drive/approvals/<id>`, a gateway page behind the person's sign-in that shows the app, the account, what it wants to save, where and a preview, with "Allow once", "Always allow <app>" and "Don't allow". The approval is bound to the person, the app and a digest of the exact arguments, lasts 15 minutes and is used once: the tool calls again with the same arguments and `approvalId`. "Always allow" belongs to that registered app only; an app that registers again asks again. Recorded as `app.write_allowed`, `app.write_denied` and `app.always_allowed`.
- **Page tools.** `drive_publish_page` publishes a page by title into a folder (see "Pages and status") and `drive_set_status` moves a page's status. Both pass the same write gate, are listed only with `drive:write`, and record the version as made by AI, with the model the tool names or else the app's name.
- **Large files.** A file too big for one MCP call (a page over the inline limit) goes first to `PUT <origin>/gateway/drive/blobs?sha256=<hex>`, with the same bearer token and the scope `drive:write`, up to 64 MB. The gateway passes the bytes on as they arrive, without holding the file, to the Drive's `/drive/app-blobs` with only `Authorization`, `Content-Type` and `Content-Length`. The Drive applies the company's `appWrites` (`deny` refuses) but asks for no approval: the bytes are stored by digest for the person who uploaded them and stay invisible until a tool call attaches them, and that call passes the full write gate. The answer is `{ sha256, size }`, which the tool sends as the blob reference. 20 uploads a minute per sign-in.
- **Files as they are.** `drive_upload_file` puts a file of the person's computer in the Drive (a finished video, a PDF, an image), or saves it as the next version of a file already there. An AI tool cannot read its own sign-in, so the first call answers with a command that carries an upload ticket instead: signed by the Drive with a key derived from its master key, good for 15 minutes, for one sign-in, one person, one digest and one size. A ticket opens nothing and stores only the bytes it names, and it stops working when the sign-in ends. The second call, with the same arguments, finds the bytes and passes the full write gate.
- **Importing pages.** `drive_import_page` brings a page from another system into a folder with its history, for company admins only, behind the same write gate. Each entry is one tab version with its original date and status label; the Drive replays them in date order, so versions, the item's creation date and the status history keep the old dates, and a status that went back is recorded as a reopen. The page's old address (`<source>:<key>`, for example `shelf:<slug>`) is kept in `item_aliases` with who made it there; calling again with the same alias adds only the entries not imported yet (tracked in `item_import_refs`), so a large page goes in several calls and an interrupted import resumes. A page whose title already exists in the folder without that alias is refused with `page_exists`. `drive_open_alias` finds the page an old address points to, when the person can open it.
- **Limits.** 120 calls a minute per sign-in and 120 registrations a minute per replica; bodies up to 1 MB.
- Recorded in the audit log: `app.authorized`, `app.revoked` and `app.refresh_reused`.
- The Drive needs `POLEN_DRIVE_PUBLIC_URL`, the public origin. Without it the MCP server and the sign-in stay off.

## Pages and status

- **A page** is an HTML page with up to four tabs: `document`, `screens`, `plan` and `lens` (an interactive map of a change). Each tab keeps its own trail of versions, numbered from 1, and the item's manifest holds the last 12 of each tab. Older entries leave the trail but stay in the item's earlier versions, so nothing is lost. A tab version is HTML, or, on the `screens` tab only, a link to the screens (an `https` address and a title).
- **The title is the address.** `POST /pages/publish` takes a title, a folder (`null` for My files), a tab and the content (`html` inline up to 900,000 characters, a `blob` of `text/html` uploaded first, or a `link`). In that folder, a page whose title folds to the same address (case, accents and punctuation ignored) gets a new version of that tab; otherwise a new page is created there. Publishing into a folder needs edit access to it, and everyone who can edit the folder reaches the same page. Renaming a page changes its address. When two pages in a folder end up with the same address, the one changed last is the one that receives new versions.
- Publishing the same content as the tab's latest version adds no version. The answer says whether the page was `created`, the tab's version number, whether it was `unchanged`, and where the status stands.
- Pages are written only through `/pages/publish`: the generic item and version routes refuse a page manifest, and a page's old version cannot be restored as a whole.
- **Status.** Items of the kinds in `driveStatusKinds` (pages today) carry one status: `draft`, `in-review`, `decided`, `delivered`, `closed`. A label is the status, optionally followed by a short kebab suffix that says what changed (`decided-option-b`). A new page starts as `draft` unless the publish carries a label.
- The status only moves forward. A label behind the current status is ignored and the answer says the status did not move; the same status with a new suffix is recorded. Going back is explicit: `reopen: true`. Publishing without a label keeps the status.
- `PUT /items/:id/status` with `{ label, reopen }` needs edit access; `GET /items/:id/status` returns the current status and the history, newest first, to anyone who can open the item. Each change is recorded as `item.status_changed` with the status, label, previous status and whether it was a reopen.
- The AI reads a page as the latest version of each tab, and the search indexes the same text.

## What changes in the engine

- A new area, `drive`: `apps/engine/src/areas/drive/`, `apps/web/src/screens/drive/`, `packages/shared/src/drive.ts`, `i18n/areas/drive.*`.
- Migration `drive_0001`: `drive_membership` (Drive URL, device id), `drive_items` (local kind and id → Drive item id, current version), `drive_cache` (cached versions with the expiry the admin sets).
- `DriveClient` signs calls and validates both directions with Zod. The routes under `/api/drive` are a thin proxy plus the move, import and write actions.
- Serializers decide what leaves the computer. A conversation sends messages, answers and chosen attachments, never raw tool output, and leaves out a question whose answer failed or has not finished. An artifact sends its files and all its versions. A project sends instructions, chosen files and chosen conversations. Connections, keys, connector logins and memory never leave.
- Moving an item marks the local record as Drive-backed. From then on its reads come from the Drive, through the cache, and its writes go to the Drive: a finished turn of the owner appends to the conversation, a new artifact version from an editor becomes the next version, a project change from an editor becomes the next version.
- Import: "Continue in my Pólen" copies a conversation into a new local one. "Edit in my Pólen" and "Use in my Pólen" open the Drive item itself in the engine.
- Shared files, each in its own small commit: the sidebar (Drive entry), the message view (Drive citations), the search screen (merged results). The project's "Share with team" becomes "Save to Drive".
- Server mode gets `POLEN_DRIVE_URL` and `POLEN_DRIVE_KEY`; without the key the Drive area stays not connected. The desktop gets the join flow in Settings.

## Plan, in small PRs

1. This document and the shared schemas of the Drive contract.
2. `apps/drive`: schema, items, folders, versions, device signatures, audit log.
3. Grants, inheritance, share API, policy caps.
4. Engine `drive` area: client, proxy, Drive home and folder screens.
5. Save to Drive and the three previews.
6. Share dialog and the admin pages.
7. Search, the answer tools and citations.
8. Desktop join and revocation.
9. Retention jobs, ownership transfer, holds and the cache expiry.
