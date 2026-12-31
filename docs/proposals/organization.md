# Organization service

Status: agreed. The screens are in the design proposal, section "Pólen · v2", from screen 223 on.

## Why

A company that adopts Pólen wants to pay for AI once, decide who uses which model, cap the spend, see every conversation and set the rules every engine follows. None of that can live in one person's engine. The organization service is a shared service next to the gateway, with its own Postgres, like the Drive.

## Principles

1. **A company key never leaves the service.** Not in a response, a log, a tool result, a model, a computer or a desktop. Admins replace or remove a key; nobody reads it, the admin included.
2. **Every request on a company key goes through the service.** The service is a model proxy that knows who is asking. It checks the model, the engine and the limit before forwarding, and it meters the answer. Claude Code and Codex use the same proxy and the same limit.
3. **A desktop without a company account never uses a company key.**
4. **The company sees every normal conversation.** Each engine sends every message and answer, signed. In an incognito chat no content leaves the device: only that it happened, who, when, which model and the cost.
5. **The log is append-only and read-only for admins.** Nothing in the API edits or deletes it. Admin reads of a conversation are themselves logged.
6. **Engines apply the policy they receive.** The service decides; the engine enforces on the device, and the proxy enforces again for company keys.

## Shape

```
browser ──► person's engine ──signed call──► org service ──► Postgres
                 │                               │
                 │ Claude Code / Codex           ├── model proxy ──► Anthropic, OpenAI, Google, ...
                 └────── bearer proxy token ─────┘
                                                 └── asks the gateway who owns a device and lists devices
desktop engine ──► gateway /gateway/org/* ──► org service   (Ed25519 for API calls, bearer for the proxy)
```

The browser never calls the service. The web interface calls its engine at `/api/company/<path>`, and the engine forwards `me` and `admin/*` to `/org/api/<path>`, signed. `engine/*` routes are never forwarded from the browser, and `account*` routes are the engine's own.

## Who is calling

- **Cloud computer.** The gateway derives a per-computer org key from the org master key and writes it into the computer's keys secret as `POLEN_ORG_KEY`, like the Drive key. The computer signs with `x-polen-device`. The service asks the gateway who owns the computer at `GET /gateway/internal/principals/computer/<name>`, signed with the org service key, caches the answer for a minute and never trusts a person the engine names.
- **Desktop with a company account.** The desktop linked from the browser (#116, #124) signs with its own Ed25519 key, in the same `x-polen-device` format with `{ kind: "desktop", computer, id }`. It signs the path the service sees (`/org/api/...`) and sends it to the gateway at `/gateway/org/api/*`. The gateway reads the desktop's public key from its own store on every call, so a removed desktop stops at once. It checks the signature over method, path and body, then replaces `x-polen-device` with an HMAC signature over the same claims (same nonce, `iat` and `exp`) made with that desktop's own key for the service (`deriveDesktopOrgKey`, `deriveDesktopDriveKey`), which only holders of the service's master key can derive, so a computer's key cannot speak for its desktops. The service checks it like a computer's call, refuses a repeated nonce, and counts the desktop as the owner of that computer. The gateway passes no other request header than `content-type`, refuses paths outside `/org/api/` after normalizing them, and stops bodies at 3 MB. Only `content-type`, `content-length` and `content-disposition` come back. The Drive uses the same piece at `/gateway/drive/api/*` → `/drive/api/*`, with its own key and bodies up to its largest upload. The gateway reads both addresses from `POLEN_GATEWAY_ORG_URL` and `POLEN_GATEWAY_DRIVE_URL`.
- **Claude Code, Codex and the engine's own model calls.** A bearer proxy token, below.
- **Admins.** A person is an admin when their email is in `POLEN_ORG_ADMINS` (fixed at deploy, cannot be demoted in the console) or an admin gave them the role. The service refuses to remove the last admin.

## Conventions

- Money is integer micro-dollars (`...Micros`), like the engine's usage. Dates are ISO 8601 strings. A month is `YYYY-MM` in the company time zone; limits reset on the 1st at 00:00 there.
- Lists take `cursor` and `limit` (at most 100) and answer `nextCursor` (or `null`).
- Errors are `{ "error": "<code>" }`: `invalid` 400, `signed_out` 401, `forbidden` 403 (not an admin), `not_found` 404, `conflict` 409 (the `version` moved on; the body carries the current one), `unavailable` 503. On an engine without a company account, every forwarded `/api/company/*` route answers 404 `no_company`. A cloud computer gets `POLEN_ORG_URL` and `POLEN_ORG_KEY`; its engine forwards `/api/company/me`, `/api/company/me/skills/*`, `/api/company/me/agents`, `/api/company/me/agents/*` and `/api/company/admin/*` to the same path under `/org/api`, signed with the org key, with the query and body unchanged and none of the browser's headers. It answers back only the status, `content-type`, `content-disposition` and the body. The browser never reaches `/org/api/engine/*`. A desktop linked to the company forwards the same routes to its gateway, at `/gateway/org/api/...`, signed with the desktop's own key over the `/org/api/...` path; the gateway checks that signature and signs again for the service. Once the desktop is unlinked, the routes answer `no_company`.
- `policies` are edited as a whole and carry a `version`; a `PUT` with an old version answers 409 `{ "error": "conflict", "current": { version, people, policies } }`. Model rules, limits, connectors and groups change one row at a time.
- Every admin write appends an audit event.
- All shapes below are Zod schemas in `packages/shared/src/org.ts`. In code each one carries the `Company` prefix (`CompanyConnection`, `CompanyUsage`), next to `MyCompany`, `ProxyToken` and the rule helpers `canUse`, `effectiveLimit`, `limitState` and `worstLimitState`.

Shared types:

```ts
type Audience = { everyone: true } | { everyone: false; groupIds: string[] };
type CompanyProvider = "anthropic" | "openai" | "google" | "mistral" | "openrouter" | "vercel" | "custom";
type Engine = "chat" | "claude_code" | "codex";
type PersonRef = { id: string; name: string | null; email: string };
type ModelSource = "company" | "plan" | "own_key" | "local";
```

## Routes for the person (`/org/api/me`)

| Route                | Screen        | Answer                                                                    |
| -------------------- | ------------- | ------------------------------------------------------------------------- |
| `GET /me`            | 205, 223, 248 | `MyCompany`                                                               |
| `GET /me/skills/:id` | engine        | `{ id, name, body }`, a published skill the person may use                |
| `GET /me/agents`     | agents        | `{ agents: MyCompanyAgent[] }`, the company agents the person looks after |

An agent's owner and editors change it under `/me/agents/:id`, without being company admins. Each route answers 404 to a person off the agent's team, 403 to an operator and to the agent's own computer, and appends the same audit events as the admin route, under the person who made the change.

| Route                                                                              | Body                                   | Answer                                                           |
| ---------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| `PATCH /me/agents/:id`                                                             | `{ instructions?, status?, modelId? }` | `MyCompanyAgent`; any other field is 400 `invalid`               |
| `PUT /me/agents/:id/skills`                                                        | `{ skillIds }`                         | `MyCompanyAgent`; 403 when it adds a skill the person cannot use |
| `GET /me/agents/:id/models`                                                        |                                        | `{ models: { id, label }[] }`, the models `modelId` accepts      |
| `/me/agents/:id/slack-channels`, `api-keys`, `webhook`, `whatsapp`, `drive-folder` | as under `/admin/agents/:id`           | as under `/admin/agents/:id`                                     |

Connectors and their rules, `policy`, `connectionId`, groups, the computer, `dailyCapMicros`, the name and picture, members, creating an agent and its turns stay under `/admin`.

```ts
type MyCompany = {
  version: string;
  company: { name: string; timeZone: string; domains: string[] };
  person: PersonRef & { role: "admin" | "member"; groups: { id: string; name: string }[] };
  connections: {
    id: string;
    provider: CompanyProvider;
    label: string;
    models: { id: string; label: string; costly: boolean }[];
    engines: Engine[];
  }[];
  limit: {
    spentMicros: number;
    limitMicros: number | null;
    warnAtPercent: number;
    state: "ok" | "warning" | "blocked";
    resetsAt: string;
    source: "person" | "group" | "default";
    groupId: string | null;
  };
  policies: Policies;
  connectors: {
    allowed: { id: string; writes: "ask" | "allowed" | "never" }[];
    custom: "allowed" | "blocked";
  };
  skills: { id: string; name: string; mode: "always" | "optional" }[];
  ownSkills: boolean;
};
```

The engine caches `GET /me` for a minute. The proxy checks the rules and the limit again on every request, so a change applies at once even before the engine refreshes.

## Routes for admins (`/org/api/admin`)

Every route answers 403 `forbidden` to a person who is not an admin.

### People and groups (screens 225, 226)

| Route                                               | Body                                  | Answer                                                                              |
| --------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /admin/people?query&groupId&role&cursor&limit` |                                       | `{ people: PersonRow[], total, nextCursor }`                                        |
| `PATCH /admin/people/:id`                           | `{ role?, managerId? }`               | `PersonRow`; 409 `last_admin`, 403 `fixed_admin`                                    |
| `PUT /admin/people/:id/access`                      | `{ access: "active" \| "removed" }`   | `PersonRow`; 409 `own_access` or `last_admin`, 403 `fixed_admin`, 503 `unavailable` |
| `GET /admin/directory`                              |                                       | `{ source: "sign_in", people, groups }`                                             |
| `GET /admin/groups`                                 |                                       | `{ groups: { id, name, members, monthSpendMicros }[] }`                             |
| `POST /admin/groups`                                | `{ name }`                            | the group; 409 `name_taken`                                                         |
| `PATCH /admin/groups/:id`                           | `{ name }`                            | the group                                                                           |
| `DELETE /admin/groups/:id`                          |                                       | 204; its model rules and limits go with it                                          |
| `GET /admin/groups/:id/members`                     |                                       | `{ people: PersonRef[] }`                                                           |
| `POST /admin/groups/:id/members`                    | `{ add: string[], remove: string[] }` | `{ members: number }`                                                               |

```ts
type PersonRow = PersonRef & {
  groups: { id: string; name: string }[];
  role: "admin" | "member";
  fixedAdmin: boolean;
  access: "active" | "removed";
  monthSpendMicros: number;
  limitShare: number | null;
  lastActiveAt: string | null;
  manager: { id: string; name: string | null } | null;
};
```

Removing a person's access keeps their history and refuses their calls to the service with 403. In the same step the service asks the gateway (`POST /gateway/internal/access`, signed over the body) to end all of the person's web sessions, desktop links and phone notifications and to refuse their next sign-in; if the gateway does not answer, nothing changes and the admin gets 503 `unavailable`. A person who never reached the service from their computer has no known subject yet, so only the service refuses them. Restoring access lets them sign in again. An admin cannot remove their own access, a fixed admin's, or the last admin's. Each change appends `access_removed` or `access_restored` and reaches the directory feed as a person change with `active`.

An admin sets each person's manager: another active person, or `null`. The person themself and any loop answer 400 `invalid`. A change appends `manager_changed`.

People appear when they first sign in with Google and use Pólen. Each sign-in also brings the person's photo: the gateway keeps the `picture` claim only when it is an `https` address on an allowed host (`POLEN_OIDC_PICTURE_HOSTS`, Google's `lh3.googleusercontent.com` by default), and the service stores that address, changes it or clears it, and never fetches the image. No other claim is kept. Google Workspace sync (the "Synced from Google Workspace" header, "Never signed in", "Suspended in Google", "Reconnect Google") comes later: `directory.source` becomes `"google"` and gains `lastSyncAt` and `failure`.

### Company AI connections (screens 227, 228, 230)

| Route                            | Body                                            | Answer                                          |
| -------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| `GET /admin/connections`         |                                                 | `{ connections: Connection[], people: number }` |
| `POST /admin/connections/check`  | `{ provider, baseUrl?, key }`                   | `{ ok: true, models } \| { ok: false, reason }` |
| `POST /admin/connections`        | `{ provider, label?, baseUrl?, key, audience }` | `Connection`                                    |
| `PATCH /admin/connections/:id`   | `{ label?, audience? }`                         | `Connection`                                    |
| `PUT /admin/connections/:id/key` | `{ key }`                                       | `Connection`, checked before it replaces        |
| `DELETE /admin/connections/:id`  |                                                 | 204                                             |

```ts
type Connection = {
  id: string;
  provider: CompanyProvider;
  label: string;
  baseUrl: string | null;
  addedAt: string;
  addedBy: { id: string; name: string | null } | null;
  keyReplacedAt: string | null;
  audience: Audience;
  models: { id: string; label: string }[];
  monthSpendMicros: number;
  status: "working" | "failing";
  failure: { reason: "key_refused" | "quota" | "unreachable" | "unknown"; at: string } | null;
};
```

`baseUrl` is required for `custom` (an OpenAI-compatible address, `https` only) and refused for the others. The key goes in a request body only, never in a query or a header the service logs. Every new or replaced key is checked by listing the provider's models before it is kept, and that list becomes the connection's models. The key is sealed with AES-256-GCM under `POLEN_ORG_SECRET_KEY`, bound to the connection's id, and no answer, log or audit event carries it. Before the service sends a key to an OpenAI-compatible address, it resolves the name and refuses any private, loopback, link-local or multicast address, including an IPv6 address that carries an IPv4 one or a translation or tunnel range. It checks the address again when it opens the connection, so a name that resolves somewhere else the second time is refused too, and it never follows a redirect.

### Models and limits (screen 229)

Each change applies at once, one row or one limit at a time, so two admins editing never overwrite each other.

| Route                             | Body                                        | Answer                                                  |
| --------------------------------- | ------------------------------------------- | ------------------------------------------------------- |
| `GET /admin/models`               |                                             | `{ rows: ModelRule[], groups }`                         |
| `PUT /admin/models/:key`          | `{ audience?, price? }`                     | `ModelRule`; the key URL-encoded; 400 `price_required`  |
| `GET /admin/limits`               |                                             | `{ warnAtPercent, limits: SpendLimit[] }`               |
| `PUT /admin/limits`               | `{ subject, perPersonMicros, totalMicros }` | `SpendLimit`; `totalMicros` only for a group            |
| `DELETE /admin/limits/people/:id` |                                             | 204, the person goes back to their group or the default |

```ts
type ModelRule = {
  key: string;
  kind: "model" | "engine";
  provider: CompanyProvider | null;
  connectionId: string | null;
  modelId: string | null;
  label: string;
  costly: boolean;
  audience: Audience;
  price: { inputMicrosPerMillion: number; outputMicrosPerMillion: number } | null;
  knownPrice: { inputMicrosPerMillion: number; outputMicrosPerMillion: number } | null;
};

type LimitSubject = { kind: "default" } | { kind: "group"; id: string } | { kind: "person"; id: string };

type SpendLimit = {
  subject: LimitSubject;
  name: string | null;
  perPersonMicros: number | null;
  totalMicros: number | null;
  monthSpendMicros: number;
};
```

Rows with `kind: "model"` have the key `model:<connectionId>:<modelId>`; the two engine rows are `engine:claude_code` and `engine:codex`. An audience of no groups (`{ everyone: false, groupIds: [] }`) means nobody.

Prices are integer micro-dollars per million tokens, like the rest of the money. A model row's `price` is the one in effect: the one the company set, or else the one in Pólen's table, which `knownPrice` always carries (`null` when the table does not know the model). The screen fills its field from `knownPrice`, and a `price` equal to `knownPrice` means the company kept the table's. A model without a price can go to nobody: it starts that way, and the `PUT` answers 400 `price_required` if it would give such a model to anyone, or clear the price of a model someone uses when the table has none. One `PUT` can carry the audience and the price together. `price: null` drops the company's price and goes back to the table's. Engine rows never have a `price` or a `knownPrice`; Claude Code and Codex pay the price of the model they ask for.

### Usage (screens 231, 232)

| Route                        | Answer                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/usage?month`     | `Usage`                                                                                                                                                         |
| `GET /admin/usage.csv?month` | `text/csv`: day, person email, person name, group, connection, model, engine, incognito, requests, input tokens, output tokens, cost in USD, estimated requests |

```ts
type Usage = {
  month: string;
  spentMicros: number;
  limitsMicros: number | null;
  reach: { using: number; total: number };
  topModel: { label: string; provider: CompanyProvider | null; share: number } | null;
  nearLimit: number;
  days: { day: string; spentMicros: number }[];
  groups: { id: string; name: string; spentMicros: number; limitMicros: number | null }[];
  people: { id: string; name: string | null; spentMicros: number; limitMicros: number | null }[];
  incognito: { chats: number; people: number; spentMicros: number };
};
```

Every amount is the month in the company time zone. `limitsMicros` adds up the per-person limit of every active person, or is `null` when someone has none. `nearLimit` counts people at 80% of their own limit or more. `reach.using` counts people with any spend. `topModel` is the model with the most spend, with its share. `days` has every day of the month. `groups` gives each group the spend billed to it and its total limit. `people` lists the top 50 by spend. `incognito` counts the incognito chats, the people behind them and their spend, never their content.

The same month's spend shows up as `monthSpendMicros` on people, groups, connections and limits ("Everyone else" counts spend billed to no group), and as `limit.spentMicros` in each person's `GET /me`. A person row's `limitShare` is their spend over their limit.

The CSV has one line per day, person, group, connection, model, engine and incognito flag, with requests, tokens, cost in US dollars and how many of those requests the proxy had to estimate. Any field that starts with `=`, `+`, `-` or `@` gets a leading `'` so a spreadsheet never runs it. Each export appends `usage_exported`.

### Audit (screens 247, 192)

| Route                                                                  | Answer                                                                                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /admin/audit/chats?query&from&to&personId&incognito&cursor&limit` | `{ entries: ChatEntry[], nextCursor }`                                                                      |
| `GET /admin/audit/chats/:id`                                           | `{ entry, messages: AuditMessage[] }`; 404 for incognito, 410 `expired` after retention; logs `chat_viewed` |
| `GET /admin/audit/chats.csv?...`                                       | `text/csv`; logs `audit_exported`                                                                           |
| `GET /admin/audit/events?category&query&from&to&actorId&cursor&limit`  | `{ events: AuditEvent[], nextCursor }`                                                                      |
| `GET /admin/audit/events.csv?...`                                      | `text/csv`; logs `audit_exported`                                                                           |

```ts
type ChatEntry = {
  id: string;
  startedAt: string;
  at: string;
  person: PersonRef;
  device: { kind: "desktop" | "computer"; name: string };
  title: string | null;
  place: { kind: "folder" | "repo"; name: string } | null;
  messages: number;
  files: number;
  engine: "moss" | "claude_code" | "codex";
  model: { label: string; source: ModelSource } | null;
  costMicros: number | null;
  incognito: boolean;
  content: "kept" | "none" | "expired";
};

type AuditMessage = {
  id: string;
  role: "user" | "assistant";
  at: string;
  text: string;
  steps: { kind: string; summary: string }[];
  files: { name: string; size: number }[];
  model: { label: string; source: ModelSource } | null;
  costMicros: number | null;
};

type AuditEvent = {
  seq: number;
  at: string;
  category: "access" | "settings";
  actor: { kind: "person" | "system"; id: string | null; name: string };
  action: AuditAction;
  object: { kind: string; id: string | null; label: string };
  detail: Record<string, string | number | boolean>;
  from: { kind: "desktop" | "computer" | "automatic"; name: string | null };
};
```

`AuditAction` is one of: `connection_added`, `connection_changed`, `connection_key_replaced`, `connection_removed`, `models_changed`, `limits_changed`, `policies_changed`, `connectors_changed`, `skill_published`, `skill_changed`, `skill_removed`, `group_created`, `group_renamed`, `group_removed`, `group_members_changed`, `role_changed`, `access_removed`, `access_restored`, `manager_changed`, `device_removed`, `chat_viewed`, `audit_exported`, `usage_exported`, `limit_warning`, `limit_reached`, `retention_purged`, `connector_tool_called`, `connector_resource_read`, `ai_tasks_changed`, `connector_tool_reviewed`. A key value never appears in `detail`.

The "Chats" and "Access and settings" tabs read the service. The "Drive" tab reads the Drive's own audit route.

### Policies, connectors and skills (screens 233, 235)

| Route                            | Body                                          | Answer                                           |
| -------------------------------- | --------------------------------------------- | ------------------------------------------------ |
| `GET /admin/policies`            |                                               | `{ version, people, policies: Policies }`        |
| `PUT /admin/policies`            | `{ version, policies }`                       | same as `GET`                                    |
| `GET /admin/connectors`          |                                               | `{ connectors: Connector[], custom, ownSkills }` |
| `PATCH /admin/connectors/:id`    | `{ audience?, writes? }`                      | `Connector`                                      |
| `PUT /admin/connectors/settings` | `{ custom?, ownSkills? }`                     | same as `GET`                                    |
| `GET /admin/skills`              |                                               | `{ skills: Skill[] }`                            |
| `POST /admin/skills`             | `{ name, description, body, mode, audience }` | `Skill`; `body` is Markdown, at most 64 KB       |
| `PATCH /admin/skills/:id`        | any of the same fields                        | `Skill`                                          |
| `DELETE /admin/skills/:id`       |                                               | 204                                              |

```ts
type Policies = {
  bring: { ownPlans: boolean; ownApiKeys: boolean; localModels: boolean };
  privacy: { incognito: boolean; chatRetentionDays: number | null; exportAll: boolean; offlineChats: boolean };
  code: {
    where: { computer: boolean; cloud: boolean };
    agents: ("moss" | "claude_code" | "codex")[];
    browser?: boolean;
  };
  alwaysAsk: { publishCode: boolean; sendMessages: boolean; runCommands: boolean };
};

type Connector = {
  id: string;
  name: string;
  description: string;
  audience: Audience;
  writes: "ask" | "allowed" | "never";
  readOnly: boolean;
};

type Skill = {
  id: string;
  name: string;
  description: string;
  mode: "always" | "optional";
  audience: Audience;
  publishedAt: string;
  publishedBy: { id: string; name: string | null };
};
```

Defaults: own plans on, own API keys off, local models on, incognito on, retention 365 days, export on, offline chats on the phone on, code on both, all three agents, the browser for the AI on, ask before publishing code and before sending messages, commands left to each person. Catalog connectors start for everyone with "ask", custom connectors blocked, own skills on. A connector `id` is a catalog id from `packages/shared/src/connector-catalog.ts`, the same catalog the engine offers; an id outside it answers 404. An audience may only name groups that exist. A skill's `body` never appears in the admin list; the engine reads it from `GET /me/skills/:id`, which answers 404 to someone outside its audience; `readOnly` connectors only take `writes: "never"`. `alwaysAsk` flags that are on cannot be relaxed by a person on the device. `privacy.offlineChats` decides whether the web app may keep, on a phone, a copy of the last chats opened there (never incognito ones) to read offline; when it turns off, the app drops what it kept. Policies saved before the field existed read it as on. `code.browser` decides whether Pólen may use its own web browser for the person; it is stored and sent only while it is `false`, so engines released before the field still read the policies, and a missing field means on.

The Drive's sharing and retention settings (screens 190, 191) belong to the Drive service.

### Company connectors

| Route                                                  | Body                                           | Answer                                      |
| ------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------- |
| `GET /admin/managed-connectors`                        |                                                | `{ connectors: ManagedCompanyConnector[] }` |
| `POST /admin/managed-connectors`                       | from the catalog or by URL                     | `ManagedCompanyConnector`, 201              |
| `PATCH /admin/managed-connectors/:id`                  | name, audience, identity, secret, OAuth client | `ManagedCompanyConnector`                   |
| `DELETE /admin/managed-connectors/:id`                 |                                                | 204                                         |
| `POST /admin/managed-connectors/:id/tools/refresh`     |                                                | `ManagedCompanyConnector`                   |
| `PUT /admin/managed-connectors/:id/tools/:tool`        | `{ writes }`                                   | `ManagedCompanyConnector`                   |
| `GET /admin/managed-connectors/:id/tools/pending`      |                                                | `{ tools: ManagedConnectorPendingTool[] }`  |
| `PUT /admin/managed-connectors/:id/tools/:tool/review` | `{ kind: "read" \| "write" }`                  | `ManagedCompanyConnector`                   |

The service lists the tools of a connector it calls itself (`polen` and `shared`) when an admin refreshes them and whenever an engine asks for them. A tool describes itself with hints (`readOnly`, `destructive`), and the service never takes a hint alone as the reason a tool only reads. For each tool it keeps the kind an admin reviewed, read or write, and the hints the tool had then:

- The first listing of a connector pins every tool as reviewed, with the kind its hints give. The migration that added reviews pinned every tool list already stored, so what ran before keeps running.
- After that, a tool that is new, or whose hints differ from the reviewed ones, is pending until an admin reviews it. A pending tool is never a read: `toolsKnown` and the live tool list send it with `readOnly: false`, and the live list marks it `destructive` when the current or the reviewed hints say so. Its rule is at most `"ask"`: a rule the admin set for it by name applies, with `"allowed"` lowered to `"ask"`; without one, a tool that would read (reviewed as a read, or new and saying it only reads) asks, and any other stays `"never"`. Engines get these rules in `MyManagedConnector.tools`, and the service applies them to the calls it makes itself.
- A tool reviewed as a write stays a write when its hints start saying it only reads.
- A review keeps the tool's current hints, so the tool stays reviewed until they change again. A review that changes anything appends `connector_tool_reviewed` with the tool, the kind and what it was before (`new`, `changed`, `read` or `write`). Only admins review.

`ManagedCompanyConnector` carries `toolKinds`, the reviewed kind of each listed tool that is not pending, and `pendingTools`, each with its current hints and the review it had (`null` for a new tool). A connector each person signs in to (`person`) lists its tools in each engine, which applies its own rules for hints. There, a tool the admin named follows the admin's rule, a tool the engine counts as a read stays with the person, and every other tool is left to the person like any tool that writes: it asks before each call until the person chooses to always allow it, and a tool that is new or whose hints changed asks again.

An engine reads a resource of a connector the service calls itself (`POST /engine/managed-connectors/:id/resources/read` with `{ uri }`) only to show a tool's app. The service takes a `ui://` address only, lists the tools as the caller and checks the address against them. The page a listed tool names in `_meta.ui.resourceUri` opens when at least one tool that names it is not `"never"` for the caller; for an agent the rule is the agent's own, within its policy, as for its tool calls. Another `ui://` address of the same server, such as a file the app loads, opens when at least one tool with an app is not `"never"` for the caller. Anything else answers 403 `resource_not_allowed` and is never read from the server. Every read, allowed, refused or failed, appends `connector_resource_read` with the address, the tool that names it when there is one, and the outcome.

### Slack

| Route                 | Body                     | Answer                         |
| --------------------- | ------------------------ | ------------------------------ |
| `GET /admin/slack`    |                          | `CompanySlackApp`              |
| `PUT /admin/slack`    | `{ botToken, appToken }` | `CompanySlackApp`              |
| `DELETE /admin/slack` |                          | 204; 404 when nothing is saved |

```ts
type CompanySlackApp = {
  configured: boolean;
  teamId: string | null;
  teamName: string | null;
  botUserId: string | null;
  botName: string | null;
  updatedAt: string | null;
};
```

The company keeps one Slack app: its bot token (`xoxb-`) and its app-level token for Socket Mode (`xapp-`). Before saving, the service checks both with Slack: `auth.test` with the bot token must answer with a bot, and `apps.connections.open` with the app-level token must answer with a socket address. A refused token is a 400 `slack_bot_token_refused` or `slack_app_token_refused`; Slack out of reach is a 503 `unavailable`. Both tokens are sealed with the service's secret key in `org_slack_app`, a table of one row, with the workspace and the bot `auth.test` named. No route, log or audit entry carries a token. Saving appends `slack_app_configured` with the workspace, the bot, whether it replaced earlier tokens and the earlier workspace when it changed; removing appends `slack_app_removed`.

#### Calls from Slack

- **Listener.** With an app saved, one replica at a time holds the lease in `org_slack_listener` (30 seconds, renewed every 10) and opens the Socket Mode connection with the app-level token. It takes `app_mention` and `message.im` events from people of the saved workspace and drops bots, edits, other workspaces and anything malformed. Each event goes to `org_slack_events`, once per event id and once per message, before it is acknowledged, so a lost acknowledgement only makes Slack send it again. Removing the app closes the connection and drops the lease. Rows are kept for 7 days.
- **Who answers.** A worker in each replica claims due rows with `FOR UPDATE SKIP LOCKED`. It reads the author with `users.info` and finds the active person with that email in an allowed domain who has signed in at least once. Someone from another workspace, a Slack Connect guest or someone without an account gets a short reply that only they see, and nothing runs.
- **Running.** The worker calls the gateway's `/gateway/internal/slack/turns` with the person and the turn, signed with the service key (see `docs/architecture.md`, "Turns from Slack"). The text drops the mention of the app. In a thread, the worker adds up to 30 earlier messages, those after the person's last answered question there, with each author's name. It reacts with 👀 while the turn runs, waits while the computer starts and polls until the answer is ready, for at most 30 minutes.
- **Who reads the answer.** A direct message gets the whole answer in a thread under it. In a channel, an answer that used no private data goes to the thread. An answer that did (`usedData`) goes to the person by direct message, with a link to the thread, and the thread gets one line naming the person. An approval waiting in the app, a failure or the limit of the person's plan becomes a line only the person sees, with a link to the conversation. Answers are escaped for Slack, so they cannot mention a channel, a group or anyone, and only `http`, `https` and `mailto` links survive.

### Devices (screen 234)

| Route                                        | Answer                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /admin/devices?query&kind&cursor&limit` | `{ counts: { desktops, phones, computers }, devices: Device[], nextCursor }` |
| `DELETE /admin/devices/:id`                  | 204; desktops and phones only, 400 `not_removable` for a cloud computer      |

```ts
type Device = {
  id: string;
  kind: "desktop" | "phone" | "computer";
  name: string;
  os: string | null;
  person: { id: string; name: string | null };
  client: { kind: "desktop" | "web_app" | "installed_app" | "cloud"; version: string | null; outdated: boolean };
  notifications: boolean;
  lastSeenAt: string | null;
};
```

The service reads devices from the gateway, which owns them, keeps the list for 30 seconds, and shows only devices whose owner is a person of the company. A cloud computer is listed with its last activity, a desktop with the name given when it was linked and the last time it connected (saved at most once an hour), and each browser signed in to the web app as a `phone` or `desktop` with client `web_app`, its system and a short name such as "iPhone · Safari". A phone whose notifications were turned on before sessions existed is listed by its push subscription. `name` is empty when the device has none (cloud computers and those older phones), and the screen shows the kind instead. `client.version` stays `null` until the clients report it. Removing a desktop revokes its link and key at the gateway and closes its open relay connection; removing a browser ends its session at once, with its notifications; removing an older phone drops its push subscription. Each removal appends `device_removed` with the owner's email.

The gateway answers `GET /gateway/internal/devices?cursor` with `{ devices: GatewayDevice[], nextCursor }`, 50 cloud computers per page with their desktops and phones, and `DELETE /gateway/internal/devices/<id>` with 204, 404, or 400 for a cloud computer. A device `id` is `computer:<computer>`, `desktop:<computer>:<device>` or `phone:<computer>:<hash of the subscription endpoint>`, so neither side ever sees a token or a push endpoint.

### Company agents

| Route                                | Body                                                                                                            | Answer                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /admin/agents`                  |                                                                                                                 | `{ agents: CompanyAgent[] }`                                               |
| `POST /admin/agents`                 | `{ slug, name, description?, instructions?, dailyCapMicros, groupIds?, policy?, connectionId?, modelId? }`      | `CompanyAgent`, 201; 409 `slug_taken`; 503 without agents domain           |
| `GET /admin/agents/:id`              |                                                                                                                 | `CompanyAgent`                                                             |
| `PATCH /admin/agents/:id`            | `{ name?, description?, instructions?, dailyCapMicros?, status?, groupIds?, policy?, connectionId?, modelId? }` | `CompanyAgent`; `status: "paused"` pauses, `"active"` resumes              |
| `POST /admin/agents/:id/members`     | `{ put: { email, role }[], remove: email[] }`                                                                   | `CompanyAgent`; 400 for an e-mail outside the allowed domains              |
| `PUT /admin/agents/:id/drive-folder` | `{ folderId }`, a Drive folder id or `null`                                                                     | `{ folderId }`; appends `agent_drive_folder_changed` with whoever chose it |
| `GET /admin/agents/:id/models`       |                                                                                                                 | `{ models: { id, label }[] }`, the models `modelId` accepts                |

```ts
type CompanyAgent = {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
  status: "active" | "paused";
  dailyCapMicros: number;
  email: string;
  members: { email: string; role: "owner" | "editor" | "operator"; name: string | null }[];
  groups: { id: string; name: string }[];
  policy: { browser: boolean; reads: "allowed" | "never"; writes: "allowed" | "never" };
  connectionId: string | null;
  modelId: string | null;
  driveFolderId: string | null;
  todaySpendMicros: number;
  createdAt: string;
  updatedAt: string;
};
```

`MyCompanyAgent` is a `CompanyAgent` with `myRole`, the person's role on that agent, and with `instructions` only for an owner or editor (`null` for an operator); `GET /me/agents` lists only agents whose members include the person's e-mail and answers 403 to an agent's computer. A member's `name` comes from the person's row once they have signed in, `null` until then.

A slug is 1 to 40 lowercase letters, digits and dashes, and never changes. Each agent is also a row of `org_people` with the agent's id and e-mail, told apart from people by its row in `org_agents`, so proxy tokens, usage and the chat audit work as for a person; that row never appears in the people list, the directory feed, groups, roles, managers, access changes, person limits, e-mail or Slack. Pausing turns the row inactive, so the agent's proxy tokens stop at once. An agent's groups live in `org_agent_groups`, not in `org_group_members`, so they never reach the directory feed or a group's member list; they decide which connections and models the agent may use and the groups its identity token carries, and leave when the group is removed. Members record who looks after an agent; owners and editors change part of it under `/me/agents/:id`, and admins change all of it. Every change appends `agent_created`, `agent_changed` (with the fields that moved), `agent_paused`, `agent_resumed` or `agent_members_changed`.

An agent's `policy` starts as `{ browser: true, reads: "allowed", writes: "never" }`. `browser` turns the browser of its computer on or off. `reads` and `writes` decide its company connector tools. An agent works alone and never asks for approval, so each tool is `allowed` or `never`: a tool the admin reviewed as a read follows `reads`; any other tool follows `writes`, and is `never` when the company's rule for it is `never` or missing (a company rule of `ask` counts as `allowed` for the agent, whose own `writes` still applies). A pending tool is `never` for the agent. The service sends these rules in the agent's `MyCompany`, which also says `autonomous: true`, in the live tool list, and applies them again to every call it relays. Migration `org_0029_autonomous_agents` turned stored `ask` values into `allowed` for `reads` and `never` for `writes`. `connectionId` names a company connection the agent may use even when its audience leaves the agent out, with every model of it that has a price; removing the connection clears it. `modelId` is the model of that connection the agent answers with: a chat model the connection offers and the agent may use, or 400 `invalid`; it needs `connectionId`, and changing or clearing the connection clears it unless the change names a model too. The agent's `MyCompany` carries it as `agentModel` while the agent can use it, and the agent's computer starts every turn with it; without one, the computer keeps its own choice. Changing it appends `agent_changed` with the field `model`.

### Answers in Slack

A message in a Slack channel linked to an agent (`docs/architecture.md`, "Direct places") starts an agent turn only when its author, read with `users.info` at that moment, is not a guest (`is_restricted`, `is_ultra_restricted`), not a bot or app user, not deleted, not from another workspace or Slack Connect (`is_stranger`, another team id), and has an e-mail whose domain is exactly one of the company domains. A refused author gets one short line when the channel is in `mention` mode and nothing in `all` mode. Someone who leaves the company stops reaching the agent only once their Slack account is deactivated.

An answer from a turn that used company data never goes to the channel: the service sends it by direct message to the person whose message started the turn and posts only a short line in the thread.

A company connector (`managed-connectors`) also takes `agentIds`, the agents it reaches. An agent reaches a company connector only when the connector names it, never through `{ everyone: true }`, and only one the service calls itself (`polen` or `shared`), since nobody signs in as an agent. With `polen` the identity token carries the subject `agent:<agentId>`, the agent's e-mail (verified, in the agents domain) and the agent's groups. A group audience on a company connector does not reach an agent; only `agentIds` does.

### Company (header of every admin screen)

| Route                  | Body                   | Answer                                  |
| ---------------------- | ---------------------- | --------------------------------------- |
| `GET /admin/company`   |                        | `{ name, timeZone, domains: string[] }` |
| `PATCH /admin/company` | `{ name?, timeZone? }` | same                                    |

## The company account on a desktop (engine only, local)

These routes live in the engine, not in the service, and are not forwarded. The desktop joins the company with the browser link (#116): the same Ed25519 key it uses for the relay. The web always has an account, so there `status` is always `linked`.

| Route                                 | Body          | Answer                                               |
| ------------------------------------- | ------------- | ---------------------------------------------------- |
| `GET /api/company/account`            |               | `CompanyAccount`                                     |
| `POST /api/company/account/sign-in`   | `{ server? }` | `CompanyAccount` with `linking.url` to open          |
| `DELETE /api/company/account/sign-in` |               | `CompanyAccount`, cancels a pending sign-in          |
| `DELETE /api/company/account`         |               | `CompanyAccount`, leaves the company on this desktop |

```ts
type CompanyAccount = {
  status: "none" | "linking" | "linked" | "failed";
  server: string | null;
  defaultServer: string | null;
  linking: { code: string; url: string; expiresAt: string } | null;
};
```

`defaultServer` comes from the desktop app's configuration (`POLEN_COMPANY_URL`); without it the screen asks for the address. A desktop linked with the old link code has no key of its own and shows `none` until it signs in from the browser.

## Routes for engines only (`/org/api/engine`)

| Route                             | Body                                                                       | Answer                                                               |
| --------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `POST /engine/proxy-tokens`       | `{ engine, connectionId, sessionId, incognitoId? }`                        | `{ id, token, expiresAt, baseUrl, family: "anthropic" \| "openai" }` |
| `DELETE /engine/proxy-tokens/:id` |                                                                            | 204                                                                  |
| `POST /engine/chats`              | `{ chats: ChatUpload[] }`, at most 2 MB                                    | `{ accepted }`; idempotent per device, chat and message              |
| `POST /engine/incognito`          | `{ sessions: { id, startedAt, endedAt, messages, models, costMicros }[] }` | `{ accepted }`                                                       |

```ts
type ChatUpload = {
  chatId: string;
  title: string | null;
  place: { kind: "folder" | "repo"; name: string } | null;
  startedAt: string;
  engine: "moss" | "claude_code" | "codex";
  messages: AuditMessage[];
};
```

The person and the device always come from the signed call, never from the body. A chat is one row per device and chat id: uploading it again adds only the messages the service has not seen, and the line keeps its counts, files, last model and the cost the engine reported (spend outside the company key). The company key's own cost for that chat comes from the proxy, through the tokens issued for that session, and the two add up in `costMicros`. An incognito session (`POST /engine/incognito`, with `engine` too) becomes a line with no title, place or messages; its company cost comes from the proxy rows that carry its `incognitoId`, and the service refuses messages for it. The chat upload alone may carry 2 MB; every other route stays at 1 MB.

The retention purge runs at start and every hour. It deletes message content older than `chatRetentionDays`, keeps each line with its count, marks a line whose last message is gone as `expired`, and appends `retention_purged` with how many messages went. With no retention it keeps everything.

The engine keeps an outbox and sends in batches, so a desktop that was offline catches up. A token is random (`polenp_` and 32 bytes), stored only as a hash, bound to the person, the device, the engine, the connection and the session, and lives at most 12 hours. The engine asks for one per run (one CLI process or one chat turn) and revokes it by `id` when the run ends, even if it lost the token. The proxy checks the person, the connection, the rules and the limit again on every request, so nothing else needs revoking. The service answers 503 when `POLEN_ORG_INTERNAL_URL`, the address computers reach it at, is not set. A linked desktop cannot reach that address, so a token asked for by a desktop carries the gateway's public proxy address instead (`POLEN_ORG_PUBLIC_URL` plus `/gateway/org/v1/...`), and the service answers 503 to desktops while that is not set. The chart sets it to the public origin. `incognitoId` ties the proxy's cost to an incognito session without any content.

In the engine, each connection of `MyCompany` is a read-only connection of kind `company` (id `company-<id>`), next to the person's own. Its models carry no price, because the company pays. Its `engines` say which of the Pólen agent, Claude Code and Codex may use it. When the person's limit is blocked, it shows as limited until `resetsAt`. The engine reads `GET /me` at most every 30 seconds and keeps the last answer while the service is down. Each run on a company model asks for its own token with the engine `chat` and the conversation as `sessionId`, calls the proxy with it, and gives it back when the run ends, even if the run fails. A refusal with `polen_limit_reached` becomes the engine's `limit_reached`.

The engine's audit outbox sends what was said after the engine joined the company: the first time it sees a company at a given address, it records that moment, and only messages written since then go up. Every minute it sends, in batches of at most 50 chats and under 2 MB, each chat's finished messages after the last one the service took; an answer still being written waits for the next round, and a batch the service refuses is sent again. A message carries its text (reasoning stays out), its files by name and size, and one step per tool call: the tool's name and, for `drive_search` and `drive_read`, the first line of what the tool returned (the item's title and `drive:id`, never its content), otherwise the tool's title. A code chat names its folder or repository by the last part of its path. An incognito chat goes to `/engine/incognito` as its message count, models and reported cost, again only when the count grows.

The engine applies the privacy and approval policies it reads from `GET /me`. With `privacy.incognito` off, it refuses to open an incognito chat (403 `incognito_off`) and the web app hides the incognito button; chats already open stay. With `privacy.chatRetentionDays` set, every hour it deletes the messages, message versions and chat attachments older than that, and chats left empty, from the engine too (library files that belong to no chat stay). `alwaysAsk.runCommands` makes every command ask, even in the code auto mode, and `alwaysAsk.publishCode` makes every publish ask; neither offers "allow for this session". `alwaysAsk.sendMessages` makes every connector tool that acts ask, even one the person set to allow. A server's read-only mark only sets the person's default; for the company's rules a rule the company set for a tool by name always applies, a tool counts as a read only when the company's own tool list says so (the kinds its admins reviewed, see "Company connectors") or, without that list, when the server marked it read-only every time the engine listed it, and a tool whose marks change goes back to ask.

The engine also applies connectors, skills and code. A catalog connector works only if the company allowed it for the person: with `writes: "never"` its tools that act are hidden, with `"ask"` they always ask. A connector counts as a catalog one only when its address (or command) is the catalog's own, so a catalog name on another address is treated as one the person added. Connectors the person added work only while `custom` is `"allowed"`; with `"blocked"` they stay off, and someone who needs a new one asks an admin to add it to the company's list. Adding or turning on a connector the company does not allow answers 403 `company_blocked`. Skills with mode `always` are part of every turn, with the company's name. Skills with mode `optional` are offered only after the person turns them on (`GET /api/skills/company`, `PUT /api/skills/company/:id`). Their bodies come from `GET /me/skills/:id` and are kept for five minutes. With `ownSkills` off, the person's own skills are not offered and new ones are refused with 403 `company_blocked`. A code session needs `code.where` to allow where it runs and `code.agents` to allow its agent; otherwise it answers 403 `company_blocked`. With `code.browser` off, the engine does not offer the browser tool. `MyCompany.skills` carries each skill's `description`, so the model knows when to use an optional one.

## The model proxy (`/org/v1`)

| Surface           | Paths                                                                                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic         | `POST /org/v1/connections/:id/anthropic/v1/messages`, `.../v1/messages/count_tokens`                                                                           |
| OpenAI-compatible | `POST /org/v1/connections/:id/openai/v1/chat/completions`, `.../v1/responses`, `.../v1/images/generations`, `.../v1/audio/transcriptions`, `GET .../v1/models` |

- Anthropic connections expose the Anthropic surface; every other provider exposes the OpenAI-compatible one. `baseUrl` from the token answer already ends at the surface, so `ANTHROPIC_BASE_URL` and `OPENAI_BASE_URL` take it as is.
- Auth is `Authorization: Bearer <token>` or `x-api-key: <token>`.
- Before forwarding: the token is live, the person is active, the connection's audience includes them, the model row and (for Claude Code or Codex) the engine row include them, and the limit is not reached.
- A refusal keeps the provider's error shape, so a CLI prints it and the engine can read it from the CLI's output, where headers never reach. The type is `polen_<reason>` and the message starts with it: `{ type: "error", error: { type: "polen_limit_reached", message: "polen_limit_reached: ..." } }` for Anthropic, `{ error: { type, code, message } }` for OpenAI. The reasons are `limit_reached`, `model_not_allowed`, `engine_not_allowed` and `connection_not_allowed`, all with status 403, and the same reason goes in `x-polen-refusal` for callers that see headers. An expired or revoked token is 401 `moss_token_expired`; a path the proxy does not forward is 404 `polen_not_found`; a metered call on a model without a price is 403 `moss_not_metered`; a provider that does not answer is 502 `moss_upstream_unreachable`.
- Only `content-type`, `accept`, `anthropic-version`, `anthropic-beta` and `openai-beta` go upstream from the request, next to the connection's own key. Cookies, forwarding headers and the person's token never do. Only `content-type` comes back.
- A provider that refuses the company key (401 or 403) turns the connection to failing with `key_refused`; the next good answer turns it back to working.
- The answer streams back unchanged. The proxy reads usage from the answer or the stream (Anthropic `message_start` and `message_delta`, OpenAI `usage` with `stream_options.include_usage` forced on, the Responses API's `response.completed`), prices it with the model row's price, and writes one usage row when the answer ends or the caller goes away. From a whole JSON answer it keeps only the top-level `usage` as the answer passes, so an answer of any size is metered.
- A metered call always leaves a usage row. A streamed answer the caller stops, or that breaks off, is charged for what it carried: the usage the provider reported so far, with output tokens raised to the streamed text divided by 3 when that is more, at most the most the call could cost, and marked `estimated` when the streamed text decided it. Otherwise, when the proxy reads no usage (the provider reports none, a whole answer is cut before it ends, or the provider runs past the time limit), the row holds the most the call could cost and is marked `estimated`: the request's size in bytes divided by 4 as input tokens, and as output tokens the request's maximum (128,000 when it names none, 8,192 per image) times `n`. Since a model without a price can go to nobody, every call the proxy forwards has a price, and the proxy refuses a metered call on a model without one.
- The proxy never logs a request or answer body, a header with a key, or a token.
- Body limit 32 MB; streams may stay open 10 minutes.
- Desktops reach the proxy at `/gateway/org/v1/*`. The gateway forwards only calls that carry a `polenp_` token in `Authorization` or `x-api-key`, passes the same request headers as the proxy, and answers back `content-type` and `x-polen-refusal`.

## Internal routes

| From → to         | Route                                                                            | Signed with           |
| ----------------- | -------------------------------------------------------------------------------- | --------------------- |
| service → gateway | `GET /gateway/internal/principals/computer/<name>`, `.../device/<computer>/<id>` | the org service key   |
| service → gateway | `GET /gateway/internal/devices?cursor`, `DELETE /gateway/internal/devices/<id>`  | the org service key   |
| Drive → service   | `GET /org/internal/directory?after=<seq>&limit=<n>`                              | `POLEN_DRIVE_ORG_KEY` |
| Drive → service   | `POST /org/internal/notifications` (`drive_shared`, `drive_comment`)             | `POLEN_DRIVE_ORG_KEY` |
| gateway → service | `POST /org/internal/notifications` (`device_linked`)                             | the gateway key       |
| service → gateway | `POST /gateway/internal/agent/turns` (`op: "start"` or `"status"`)               | the org service key   |

The service owns people, groups, memberships and roles; the Drive keeps a copy for its own joins, and its admins come from the same roles. The gateway derives both service keys from their master keys and accepts each only on the routes above. The gateway key is a third key derived from the org master key (`deriveServiceKey(master, "gateway")`), used only to tell the service that a desktop was linked or a new browser signed in; the service accepts it on that route and nowhere else.

The directory feed is an append-only log. `after=0` replays it from the start, so it rebuilds the current state; `limit` is at most 1000 (500 by default). The answer is `{ seq, more, changes }`, where `seq` is the last one in the page; with `more`, ask again with `after=seq`. Writers take one lock, so `seq` grows in commit order. Each change carries its own `seq` and one of:

- `{ kind: "person", person: { id, email, sub, name, picture, active, role, managerId } }`: a new person, or any change to one, always whole. `managerId` is the manager's id or `null`; a reader treats it missing as `null`. `picture` is the photo address from the person's last sign-in, an `https` URL of up to 2,000 characters, or `null`; a reader treats it missing, or anything else, as `null`.
- `{ kind: "group", group: { id, name } }`: created or renamed.
- `{ kind: "member_added" | "member_removed", groupId, personId }`.
- `{ kind: "group_removed", groupId }`, after a `member_removed` for each member.

The Drive signs feed calls as `{ kind: "service", name: "drive" }` with `POLEN_DRIVE_ORG_KEY`, which is `deriveServiceKey(orgMaster, "drive")`. The service checks it by deriving the same key from its own master, so neither side holds the other's master key, and this key differs from the one the Drive uses with the gateway.

## Rules

- **Who may use a model.** A person may use a model row when its audience is everyone or includes one of their groups. Claude Code and Codex on a company key need their engine row and the model row.
- **Which limit applies.** A per-person override first; otherwise the highest per-person limit among the person's groups that set one; otherwise the default ("Everyone else"). The group that gave the limit is the person's billing group, and their spend counts toward that group's total only, so group totals never count a person twice.
- **Warning and block.** At 80% of the person's limit, or of their billing group's total, `limit.state` turns `warning` and the person gets one notification. At 100% the proxy refuses company models, Claude Code and Codex on the company key until the 1st; the person's own plan keeps working. Each crossing appends `limit_warning` or `limit_reached`. A request already running finishes. Before forwarding a metered call, the proxy takes a reservation for it under a lock on the person (and on the billing group when the group has a total). What is left of the limit is the month's spend plus the reservations of calls still running, so calls running at the same time share it. The proxy lowers every maximum the request names (`max_tokens`, `max_completion_tokens`, `max_output_tokens`) to the output tokens that the rest of the limit pays for at the model's output price, divided by `n`. A request that names no maximum gets one whenever that amount is below 128,000 tokens. The proxy refuses with `limit_reached` when not one token per choice fits, or when the call cannot be capped (an image or a transcription) and its most expensive output would not fit. The reservation holds the call's worst case: the request's bytes divided by 4 as input tokens, and as output tokens the maximum sent (128,000 when it names none, 8,192 per image) times `n`. The call's usage row replaces its reservation when the call ends. A call that fails releases its reservation, and a reservation left behind expires after 15 minutes. So only the input of the last request can pass the limit.
- **Company agents.** An agent may use the company connections and models open to everyone or to one of its groups, and its own connection, and its limit is its own daily cap in the company time zone, not a monthly one or a group's. Its spend counts in the company's total and in the usage CSV under its name, never toward a group. Its policies keep the company's retention and export, turn off own plans, own keys, local models, incognito and code, keep the browser as its policy says, and always ask before publishing, running a command or sending a message. A request already running finishes; the next one is refused with `limit_reached` until midnight.
- **Retention.** `chatRetentionDays` removes message content from the service and from engines after that time. The chat entry (who, when, model, cost) stays for the audit retention. The only deletion in the service is that scheduled purge, which appends `retention_purged` with the count.
- **Which chats are sent.** Every normal chat on a device with a company account, whatever the AI: company key, own plan, own key or local model.

## Storage

Postgres database `moss_org`, migrations under a lock like the Drive. Tables: `people`, `groups`, `group_members`, `connections` (key encrypted with AES-256-GCM under `POLEN_ORG_SECRET_KEY`, the connection id as associated data), `model_rules`, `limits`, `policies`, `skills`, `proxy_tokens`, `usage`, `spend_reservations`, `usage_daily`, `audit_chats`, `audit_messages`, `audit_events` (hash chain, append-only triggers), `device_nonces`, `managed_connectors`, `managed_connector_tool_rules`, `managed_connector_tool_reviews`, `agents`, `agent_members`, `agent_groups`, `managed_connector_agents`, `request_queues`, `request_queue_members`, `requests` and `request_events`.

## Delivery

Small PRs, each with tests and base `main`:

1. This contract and the Zod schemas in `@polen/shared/org`, so the console can be built against fakes.
2. The service skeleton: config, Postgres, migrations, device auth, admins, `GET /me`, people, groups, company, audit events. The gateway's per-computer org key and service key. Helm chart.
3. Connections with encrypted keys and the key check.
4. Model rules, limits and policies in `GET /me`.
5. Proxy tokens and the model proxy with metering.
6. Usage and CSV.
7. Chat audit, incognito records and the retention purge.
8. Skills.
9. Devices, with the gateway's internal device routes.
10. Engine: the company account on the desktop, the company connection, model calls through the proxy, the audit outbox, applying the policies, and `/api/company/*`.
11. Gateway `/gateway/org/*` for desktops.
