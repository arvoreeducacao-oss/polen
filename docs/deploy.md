# Deploying the web version

The web version runs on Kubernetes. A gateway signs people in with your identity provider and gives each person their own Pólen computer, created on their first sign-in. The Helm chart in `deploy/helm/polen` installs everything; this page uses the fictional company Northwind and `polen.northwind.example.com`. To run it on one machine with Docker instead, see [Running the web version with Docker](docker.md).

## What runs

| Piece     | Kubernetes object                      | Image                                | What it holds                                                                     |
| --------- | -------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------- |
| Gateway   | Deployment, Service, Ingress           | `deploy/docker/gateway.Dockerfile`   | Sign-in, the session cookie, the proxy, starting and stopping computers.          |
| Computer  | One StatefulSet and Service per person | `deploy/docker/computer.Dockerfile`  | The engine, the interface and the official CLIs (Claude Code, Codex, Gemini CLI). |
| Workbench | Second container in the same pod       | `deploy/docker/workbench.Dockerfile` | Where the agent's commands and terminals run. No CLI, no secret.                  |
| Org       | Deployment, Service (optional)         | `deploy/docker/org.Dockerfile`       | People, groups, admins and the company's rules. See the section below.            |

Each computer has two volumes:

- `home`, mounted only in the engine container at `/home/moss`: the CLI logins, the Pólen database and the encrypted key store. The path keeps its first name on purpose: files saved on this disk point at it.
- `work`, mounted only in the workbench container at `/work`: the person's projects and the tools the agent installs.

The two containers share only a small in-memory folder for the workbench socket. The workbench never sees the CLI logins, and the engine never runs the agent's commands. Inside the workbench, the agent's commands run as their own user (`computers.agentUser`, 1000 by default) and only the engine's group (`computers.socketGroup`, 2000 by default) can open the socket. The workbench server itself runs as root with a short list of capabilities, so it can start commands as that user.

## Before you start

- Kubernetes 1.27 or newer, with a storage class that offers `ReadWriteOnce` volumes. Nodes can be `amd64`, `arm64` or both.
- An Ingress controller that keeps WebSocket and server-sent event connections open (the terminal and the live conversation use them).
- A DNS name and a TLS certificate for it.
- A container registry your cluster can pull from.
- A dedicated namespace. The gateway can read and create secrets there, so keep other workloads out of it.
- If the namespace enforces Pod Security Standards, use `baseline`, not `restricted`: the workbench container runs as root to start the agent's commands as their own user, with capabilities from the baseline list only.

## 1. Build and push the images

The images build for `linux/amd64` and `linux/arm64`, and CI builds and tests both. Publish one multi-architecture image per piece, so the cluster pulls the right one on any node:

```sh
docker buildx create --name polen --use
for image in gateway computer workbench org; do
  docker buildx build \
    --platform linux/amd64,linux/arm64 \
    -f "deploy/docker/${image}.Dockerfile" \
    -t "registry.example.com/northwind/polen-${image}:0.1.0" \
    --push .
done
```

Building the other architecture on one machine runs under emulation and is slow, because the terminal module compiles from source. Docker Desktop has emulation built in; on Linux, install it once with `docker run --privileged --rm tonistiigi/binfmt --install arm64,amd64`. To build faster, build each architecture on a machine of that architecture, push them with their own tags, and join them:

```sh
docker buildx imagetools create \
  -t registry.example.com/northwind/polen-computer:0.1.0 \
  registry.example.com/northwind/polen-computer:0.1.0-amd64 \
  registry.example.com/northwind/polen-computer:0.1.0-arm64
```

The computer image pins the CLI versions with the build arguments `CLAUDE_CODE_VERSION`, `CODEX_VERSION` and `GEMINI_CLI_VERSION`. Each CLI installs the native build for the image's architecture.

## 2. Create the sign-in client

With Google (the default issuer):

1. Create an OAuth client of type "Web application".
2. Add the redirect URI `https://polen.northwind.example.com/gateway/callback`.
3. Make the consent screen internal to your organization.

Any OpenID Connect provider with discovery works: set `oidc.issuer` and turn off `oidc.requireHostedDomain`, which only applies to Google. The gateway keeps the `picture` claim of each sign-in only when it is an `https` address of up to 2,000 characters on one of `oidc.pictureHosts`, and passes that address, never the image, to the organization service and the Drive.

## 3. Create the gateway secret

The chart never creates secrets. It reads three keys from a secret you create:

```sh
kubectl create namespace polen
kubectl -n polen create secret generic polen-gateway \
  --from-literal=oidc-client-secret='<the OAuth client secret>' \
  --from-literal=session-key="$(openssl rand -base64 32)" \
  --from-literal=identity-master-key="$(openssl rand -base64 32)"
```

- `session-key` signs the browser cookies. Changing it signs everyone out.
- `identity-master-key` derives each computer's key for the signed identity header. Each computer's key is copied once into its `<computer>-keys` secret, so changing the master key locks existing computers out until their `POLEN_IDENTITY_KEY` is updated with the newly derived key.

If you run the company Drive, add a fourth key, `drive-master-key`, also from `openssl rand -base64 32`, and give the Drive only this key. The gateway derives each computer's own Drive key from it and adds it to the computer's `<computer>-keys` secret as `POLEN_DRIVE_KEY`: new computers get it at once, existing ones the next time they wake. A Drive that leaks its key still cannot speak as a computer to the gateway, because the identity master key stays with the gateway.

Each `<computer>-keys` secret also holds that computer's key-store master key, created at random with the computer. Never delete it while the computer's `home` volume should stay readable: without it the stored API keys cannot be decrypted.

## 4. Install

Copy `deploy/helm/polen/values.example.yaml`, fill in your values, then:

```sh
helm install polen deploy/helm/polen --namespace polen -f values.yaml
```

The main values:

| Value                                                                    | Meaning                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicOrigin`                                                           | The address people open, such as `https://polen.northwind.example.com`.                                                                                                                                                                                                                                 |
| `allowedDomains`                                                         | Email domains that may sign in.                                                                                                                                                                                                                                                                         |
| `oidc.clientId`, `oidc.issuer`                                           | The sign-in client.                                                                                                                                                                                                                                                                                     |
| `oidc.requireHostedDomain`                                               | With Google, also require the Workspace domain claim. Refuses personal Google accounts made on a work address.                                                                                                                                                                                          |
| `oidc.pictureHosts`                                                      | Hosts a profile photo from the sign-in may come from. Default Google's `lh3.googleusercontent.com`; empty keeps no photos.                                                                                                                                                                              |
| `oidc.appClientIds`                                                      | OAuth clients of a phone app of yours. When set, `POST /gateway/app-sign-in` starts a session from an ID token they issued in the last 10 minutes. Default empty, off.                                                                                                                                  |
| `phoneApp.userAgent`                                                     | Text the browser inside a phone app of yours adds to its user agent, such as `NorthwindApp/`. See [Opening Pólen from a phone app](#opening-pólen-from-a-phone-app-optional). Default empty, off.                                                                                                       |
| `gateway.existingSecret`                                                 | The secret from step 3. Key names can be changed in `gateway.secretKeys`.                                                                                                                                                                                                                               |
| `images.*`                                                               | Repositories and tags from step 1, and `images.pullSecrets`.                                                                                                                                                                                                                                            |
| `ingress.*`                                                              | Host, class, TLS secret name and controller annotations.                                                                                                                                                                                                                                                |
| `computers.idleMinutes`                                                  | Minutes without traffic before a computer stops. Default 30.                                                                                                                                                                                                                                            |
| `computers.homeSize`, `computers.workSize`, `computers.storageClassName` | The two volumes per person.                                                                                                                                                                                                                                                                             |
| `computers.engine.resources`, `computers.workbench.resources`            | Requests and limits for each container.                                                                                                                                                                                                                                                                 |
| `computers.github.clientId`                                              | Client id of the GitHub app used to sign in from the cloud. Only the engine container gets it. Empty turns publishing off.                                                                                                                                                                              |
| `computers.internalHosts`                                                | Company apps in the same cluster that computers reach without leaving it. See below. Default none.                                                                                                                                                                                                      |
| `computers.handover.enabled`                                             | A computer changes to a new version without going down, with a second slot for the engine. See [Upgrading](#upgrading). Default false.                                                                                                                                                                  |
| `computers.handover.people`                                              | Only these e-mails get the second slot. Empty means everyone.                                                                                                                                                                                                                                           |
| `computers.handover.port`, `computers.handover.resources`                | Port and resources of the second slot. Default 4320, with requests of 100m CPU and 256 MiB.                                                                                                                                                                                                             |
| `computers.warmSlots`, `computers.warmSlotPriorityClass`                 | Placeholders that keep room and both images ready for the next computer. See below. Default 0.                                                                                                                                                                                                          |
| `computers.preferWarmSlotNode`                                           | Computers prefer the node of a placeholder, which already has both images. See below. Default false.                                                                                                                                                                                                    |
| `computers.namePrefix`                                                   | Prefix of each computer's stateful set, service, volumes and secrets, such as `northwind-`. The computer's own name, its keys and everything stored under it stay `moss-`, so set it only on a new namespace whose volumes and secrets already carry the new names. Default empty, which keeps `moss-`. |
| `networkPolicy.*`                                                        | See below.                                                                                                                                                                                                                                                                                              |

With ingress-nginx, keep long timeouts and no buffering, as in the example values, so live conversations and terminals are not cut.

## What each person costs

With the default values, each person's computer asks for:

| While the computer is | CPU requested                      | Memory requested     | Memory limit                          | Disks                                |
| --------------------- | ---------------------------------- | -------------------- | ------------------------------------- | ------------------------------------ |
| On                    | 500m (engine 250m, workbench 250m) | 1 GiB (512 MiB each) | 6 GiB (engine 2 GiB, workbench 4 GiB) | 25 GiB (`home` 5 GiB, `work` 20 GiB) |
| Asleep                | none                               | none                 | none                                  | 25 GiB                               |

While it is on, it can also use up to 5 GiB of node disk for temporary files (engine 1 GiB, workbench 4 GiB), freed when it stops. A computer stays on while it is used, and for `computers.idleMinutes` after that.

The gateway is shared by everyone: two replicas of 50m CPU and 96 MiB requested each, 256 MiB limit.

Change the sizes with `computers.engine.resources`, `computers.workbench.resources`, `computers.homeSize` and `computers.workSize`. The disks keep their size once created.

## Starting computers faster

A computer that lands on a full cluster waits for a new node, then pulls the computer and workbench images. That can take a couple of minutes. `computers.warmSlots` keeps that many placeholders running, each with the same requests as a computer and both images at the current tags. When a computer needs room, the scheduler evicts a placeholder at once, and the computer starts on a node that already has its images. The cluster autoscaler then brings room for the placeholder in the background, and it pulls the images there for the next one. After each upgrade, the placeholders pull the new tags.

Placeholders need a PriorityClass below the default, which the chart does not create because it is cluster-wide. Create it once and name it in `computers.warmSlotPriorityClass`:

```yaml
apiVersion: scheduling.k8s.io/v1
kind: PriorityClass
metadata:
  name: polen-warm-slot
value: -10
preemptionPolicy: Never
globalDefault: false
description: Placeholders that any pod may evict.
```

Each placeholder costs what one computer that is on costs. The placeholders spread across zones. A returning computer whose disks live in another zone still waits for room in its own zone.

A placeholder is evicted only when no node has room for the computer. When another node has room, the computer goes there and pulls its images. With `computers.preferWarmSlotNode`, computers prefer the node of a placeholder, which already has both images. They land there whenever that node fits them next to the placeholder. When it does not fit, they go elsewhere as before.

## The company Drive (optional)

The company Drive is a shared service next to the gateway. People's computers call it with signed requests; browsers never reach it directly. To turn it on, set `drive.enabled` and give it:

- `images.drive`: the Drive's image.
- A PostgreSQL database. Put its URL (`postgres://...`) in the secret under `drive-database-url`. On Amazon RDS with IAM database authentication, set `drive.databaseIamAuth: true` and leave the password out of the URL; see [Amazon RDS without a password](#amazon-rds-without-a-password-optional).
- The `drive-master-key` from step 3. The Drive checks each computer's Drive key with it, and never gets the identity master key.
- Nothing for the people: the Drive asks the gateway who owns each computer, over the gateway's internal route, signed with a key derived from the same `drive-master-key`.
- People, groups and admins come from the organization service when you run it: set `POLEN_DRIVE_ORG_URL` to its address and `POLEN_DRIVE_ORG_KEY` to the Drive's key for it, derived from the organization master key. The Drive then copies the company directory every 30 seconds, matches people by email, keeps only people in `POLEN_ALLOWED_DOMAINS`, and removes a deleted group's access. Without them, people still arrive as they sign in, and there are no groups.
- An S3 bucket for file contents in `drive.blobs.bucket`, with `prefix`, `region` and, for S3-compatible storage, `endpoint`. Give the bucket access through the service account, for example with `drive.serviceAccount.annotations` and an IAM role that can only read and write that prefix. Storing files in a folder (`POLEN_DRIVE_BLOB_DIR`) is only for running the Drive outside Kubernetes.

The Drive reads the same secret as the gateway unless you set `drive.existingSecret`. Its NetworkPolicy lets in only the people's computers. It lets out DNS, the gateway, and what `drive.egress` allows, by default TCP 5432 (PostgreSQL) and 443 (object storage) to any address. Narrow it to your database and storage addresses if you can.

With the Drive comes the screen renderer (`render`), which draws the pictures of Screens files with headless Chromium from the Drive's image. It has no secret and no service account token, takes requests only from the Drive and may reach only port 443 on addresses outside `networkPolicy.blockedEgressCidrs`, for the fonts and images a screen loads. Set `render.enabled: false` to turn it off; the canvas then draws each screen live in the browser and agents get no screenshot.

Set `rooms.enabled: true` to run document rooms (`rooms`), where several people edit one Drive document at once. It runs from the Drive's image with the Drive's secret and service account, as exactly one pod replaced whole on every deploy (a new pod starts only after the old one saved and stopped), and takes connections only from computers, the gateway and the Drive. The Drive reaches it at `POLEN_DRIVE_ROOMS_URL` (set by the chart) to save an AI tool's change into a running room, signed with the Drive's service key derived from the Drive master key both pods already hold, so no new secret is needed.

## The organization service (optional)

The organization service holds the company's people, groups, admins and rules, next to the gateway with its own PostgreSQL. People's computers call it with signed requests; browsers never reach it directly. To turn it on, set `org.enabled` and give it:

- `images.org`: the image from `deploy/docker/org.Dockerfile`.
- `org.admins`: the emails that are always admins, at least one, inside `allowedDomains`. They cannot be demoted in the console; other admins are named there. The chart refuses an empty list.
- `org.companyName`: the name people see. Without it the service shows the first allowed domain.
- A PostgreSQL database. Put its URL in the secret under `org-database-url`. A database of its own is simplest; the service's tables start with `org_`, so sharing one also works. On Amazon RDS with IAM database authentication, set `org.databaseIamAuth: true` and leave the password out of the URL; see [Amazon RDS without a password](#amazon-rds-without-a-password-optional).
- `org-master-key`, from `openssl rand -base64 32`. The gateway derives each computer's org key from it and writes it into the computer's keys secret as `POLEN_ORG_KEY`, as it does for the Drive. The service checks those keys and signs its questions to the gateway with keys derived from the same master.
- `org-secret-key`, another `openssl rand -base64 32`. It seals the company's AI keys in the database. Keep a copy: without it the stored keys cannot be opened, and each one has to be added again.

The service reads the same secret as the gateway unless you set `org.existingSecret`; the gateway reads `org-master-key` from that secret too. Its NetworkPolicy lets in only the people's computers, the gateway and, when it runs, the Drive, plus the readers in `org.identityKeyReaders` on the identity keys port alone. It lets out DNS, the gateway, TCP 443 to addresses outside `networkPolicy.blockedEgressCidrs` (the AI providers), TCP 5432 to the database, and any extra rules in `org.egress`. The 5432 rule goes to any address unless you list the database's ranges in `org.databaseCidrs`. List them when the database sits in a range that `networkPolicy.blockedEgressCidrs` blocks: some NetworkPolicy engines, such as the AWS VPC CNI agent, apply the `except` of the 443 rule to every port, so a rule with no destination never reaches that range, while a narrower CIDR does.

When the Drive runs too, it reads people and groups from this service. The chart gives the Drive the service's address and lets it through the network; give the Drive its own key for it, never the org master. Derive it once and store it in the Drive's secret as `drive-org-key`:

```sh
master_hex="$(printf '%s' "$ORG_MASTER_KEY" | base64 -d | xxd -p -c 256)"
printf 'moss-service-key.v1\ndrive' | openssl dgst -sha256 -mac HMAC -macopt "hexkey:${master_hex}" -binary | base64
```

## Amazon RDS without a password (optional)

The Drive and the organization service can sign in to Amazon RDS for PostgreSQL with IAM database authentication instead of a password. Turn it on per service with `drive.databaseIamAuth` or `org.databaseIamAuth` (`POLEN_DRIVE_DATABASE_IAM_AUTH=true` or `POLEN_ORG_DATABASE_IAM_AUTH=true`). Then:

- The database URL names the host, port, database and user, and no password, for example `postgres://northwind_drive@tools.db.example.com:5432/northwind_drive`. The service refuses a URL with a password.
- Each new connection gets a fresh 15-minute token, signed with the pod's AWS credentials. Give the service account an IAM role with `rds-db:connect` on that database user, with `drive.serviceAccount.annotations` or `org.serviceAccount.annotations`. The region comes from `AWS_REGION`, which EKS sets for a pod with a role.
- The connection always uses TLS and checks the server certificate against the Amazon RDS certificate authorities. Settings in the URL do not turn that off.
- In the database, grant the user the `rds_iam` role.
- Signing the token reaches AWS STS on TCP 443. The organization service already reaches 443 outside `networkPolicy.blockedEgressCidrs`; the Drive reaches it through `drive.egress`.

## Company agents (optional)

A company agent is an assistant of the company itself, such as one that answers a team's requests, with its own cloud computer, instructions and daily spending cap. To turn agents on:

- Set `org.agentsDomain` to a domain reserved for agents, such as `agents.northwind.example.com`. Each agent gets the address `<slug>@<agentsDomain>`. It must not be one of `allowedDomains`, and nobody should be able to sign in with it. Without it the service refuses to create agents.
- Company connectors granted to an agent are called by the organization service, so an address inside the cluster must be allowed in `org.egress`.
- Nothing outside the release reaches an agent: only the organization service sends it turns.
- Drive links posted in Slack: add the company's address (the host of `publicOrigin`) to the app's unfurl domains, the bot event `link_shared`, the bot scopes `links:read`, `links:write`, `channels:read`, `groups:read`, `users:read` and `users:read.email`, and turn on Interactivity. Reinstall the app after changing scopes. `links:write` lets the app show a preview under the link: the folder, title, a sentence and the status when every person in the channel can open the item, only the title and the status otherwise. Without it the previews fail with one log line and the offer to give access still works. The picture in a full preview needs the render service. Add the bot scope `files:write` so the service uploads the picture to Slack; without it Slack fetches the picture from `/gateway/drive/slack-preview.png`, which then must be reachable from the internet, and when it is not the preview shows without the picture. The chart sets `POLEN_ORG_DRIVE_URL` when the Drive is on and lets the organization service reach it.
- An agent's request queue works through the company's Slack app. It reads every message of its requests channel, answers in request threads with the agent's name and icon, tells the team channel about handoffs and sends each assignee a daily direct message. The app needs the bot scopes `chat:write`, `chat:write.customize`, `channels:history`, `groups:history` (for a private requests channel), `im:write`, `users:read` and `users:read.email`, and the bot events `message.channels` and `message.groups`. Turn on Interactivity in the app settings, so the Approve and Deny buttons of an agent's approvals reach the service over Socket Mode; no request URL is needed. Invite the bot to the requests channel and the team channel, and to the approvals channel when the queue has one. Import the earlier requests before turning the queue live.

### The agent's own computer

Each company agent can run on a computer made for its work: its own image for the commands, a bigger work disk and a network profile of its own. People always keep the default computer. An admin chooses from closed lists that only the chart sets, never a free image address:

```yaml
computers:
  agentImages:
    requests: registry.example.com/northwind/polen-agent-requests
  networkProfiles:
    reports-db:
      - to:
          - ipBlock:
              cidr: 10.20.0.0/16
        ports:
          - protocol: TCP
            port: 3306
  agentMaxDiskGi: 500
```

- `computers.agentImages` maps a key to an image repository, without a tag. The tag is always `images.workbench.tag`, so the agent's image must be built from the workbench image of the same release, and rebuilt with every release. A change in the agent's image alone also needs a new tag: a node pulls an image only when its tag changes, so a release that reuses the tag leaves the agent's computer on the old image. It replaces only the workbench container, where the agent's commands run; the engine keeps the release's own image. The chart refuses a value with a tag or a digest.
- `computers.networkProfiles` maps a name to NetworkPolicy egress rules. The chart renders one more NetworkPolicy per profile that selects only computers labelled `polen.dev/network-profile: <name>`. NetworkPolicies add up, so the profile opens those destinations on top of the default rules and closes nothing. Use narrow CIDRs or pod selectors: some engines, such as the AWS VPC CNI agent, apply the `except` list of the default rule to every port of a broad rule.
- The disk an admin picks is the work disk. It only grows: the organization service refuses a smaller number than before or than `computers.workSize`, and the gateway resizes the agent's existing volume claim in place, which needs a storage class with `allowVolumeExpansion`. The gateway gets `get` and `patch` on persistent volume claims for it.
- The admin sets them with `PUT /org/api/admin/agents/<id>/computer`, as `{"imageKey": "requests", "diskGi": 80, "networkProfile": "reports-db", "identityAudiences": []}`, and reads the lists with `GET` on the same path. The organization service sends the choice with each of the agent's turns. A computer that is asleep wakes with it. One that is running gets the new network profile label and a bigger disk at once, and the new image the next time it has been idle for 5 minutes. The gateway gets `patch` on pods to change the label.

### The agent's own identity

An agent's computer can carry a short token that says who the agent is, so a secrets manager or a cloud can give it access without a stored password. The organization service signs it with the same ES256 key it uses for connectors:

- `iss` is `<publicOrigin>/org`, `sub` is `agent:<agent id>`, `aud` is one audience the admin listed for that agent, and `exp` is 15 minutes after `iat`. The header has `typ: JWT` and the `kid` of the published key.
- An admin lists an agent's audiences with `PUT /org/api/admin/agents/<id>/computer`, as `{"identityAudiences": ["openbao"]}`. Up to 8, each made of letters, digits, dots, dashes and underscores, starting with a letter or digit. The service never signs a token for an audience that is not on the list, and never for a person.
- The engine asks for the tokens over its signed connection to the service and writes each one to `/var/run/polen/identity/<audience>.jwt`, in a memory-only folder, readable only by the agent's user (mode `0400`). It renews them at two thirds of their life and removes the file of an audience the admin took away. The agent's commands see the folder read-only. While the computer starts, the engine asks again every second until the first answer, and the agent's commands wait for it, up to 45 seconds.

The service publishes the public key at `/org/.well-known/jwks.json`. To let a reader inside the cluster check tokens without going through the public address, the service also answers only that key and the discovery document on a port of its own, `org.keysPort` (8093). List the pods allowed on it:

```yaml
org:
  identityKeyReaders:
    - namespace: vault
      podLabels:
        app.kubernetes.io/name: openbao
```

Point the reader at `http://<release>-org.<namespace>.svc:8093/org/.well-known/jwks.json` and bind the issuer to `<publicOrigin>/org`. Nothing on that port reaches the rest of the service, and nothing new opens to the internet.

## E-mail notifications (optional)

The organization service can e-mail people when someone shares a Drive item or folder with them, mentions them in a comment or answers their comment, when their AI spend reaches 80% or 100% of their monthly limit, and when a new desktop or phone is linked to their account. Each person turns each kind on or off in Settings, under Notifications and devices; all four start on. It needs the organization service.

E-mail goes out over SMTP, so any provider with an SMTP relay works. It stays off until `org.mail.host` is set. Set:

| Value               | What it is                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `org.mail.host`     | The SMTP server, such as `smtp.sendgrid.net` for SendGrid.                                                                     |
| `org.mail.port`     | `587` by default, with STARTTLS. Port `465` uses TLS from the start.                                                           |
| `org.mail.tls`      | `starttls` or `implicit`, only when the port does not say it. The service never sends over a connection without TLS.           |
| `org.mail.user`     | The SMTP user, such as `apikey` for SendGrid. Leave it empty for a relay that takes no sign-in.                                |
| `org.mail.from`     | The sender address, such as `polen@northwind.example.com`. The provider must accept it as a verified sender or domain.         |
| `org.mail.language` | `en` or `pt-BR`, for people who never opened their notification settings. Each person's own language wins once they open them. |

Store the SMTP password (for SendGrid, an API key with only the Mail Send permission) in the organization service's secret under the key named by `org.secretKeys.smtpPassword`, `smtp-password` by default. With a user and no password the service starts with e-mail off and says so in its log. The chart adds one NetworkPolicy rule for the SMTP port, to addresses outside `networkPolicy.blockedEgressCidrs`, and sets `POLEN_ORG_PUBLIC_URL` from `publicOrigin`, which every link in an e-mail starts with.

What the e-mails hold and how they leave:

- Only addresses in `allowedDomains` receive e-mail; the service checks when it queues one and again before it sends it.
- An e-mail says what happened (who, which item, which role, which date) and links to Pólen. It never carries a conversation, a comment's text, a file's content or a secret. Links go straight to Pólen, with no click tracking and no images.
- Each e-mail is queued in the service's database and sent in the background, so a provider outage never slows the share, the comment or the chat that caused it. A failed send is retried with growing pauses for about four hours. A refused address is not retried. Each event is queued once per person, and a retry keeps the same `Message-ID`. Each e-mail also carries a unique `X-Entity-Ref-ID`, and a comment e-mail shows the time of the comment, so Gmail does not fold several e-mails about the same item into one conversation and hide the later ones as repeated text.
- Finished e-mails lose their body at once and leave the database after 30 days.

## Feature flags in PostHog (optional)

Some features reach only the people a company turns them on for. The organization service asks a [PostHog](https://posthog.com) project which of them are on for each person, by e-mail, and tells that person's engine. Until `org.featureFlags.url` is set, every such feature stays off for everyone in the company. Set:

| Value                         | What it is                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `org.featureFlags.url`        | The PostHog address, such as `https://posthog.northwind.example.com`.          |
| `org.featureFlags.projectKey` | The project's API key, `phc_...`. PostHog makes it public, so it is no secret. |

Each flag is named after the product and the feature: `polen-agent-voice` for talking with your agent out loud, and `polen-phone-widgets` for asking for a phone widget in a chat. Turn a flag on for some people with a release condition on the person property `email`; the service sends the e-mail as that property. An answer is kept for one minute per person. When PostHog does not answer in 2 seconds, the person keeps the last answer, and a person never answered keeps every feature off. Without a company, the desktop talks with your agent out loud and makes no phone widgets. The chart's NetworkPolicy already lets the service reach port 443 outside `networkPolicy.blockedEgressCidrs`.

Talking with your agent also needs the company's Google key. Store a Gemini API key in the organization service's secret under the key named by `org.secretKeys.geminiLiveKey`, `gemini-live-key` by default, and restart the organization service, which reads it at start. The service then mints the one-use Gemini Live token for each person whose flag is on, and the key never leaves the service. Without the key, `agent-voice` stays off for everyone, whatever the flag says.

## Model traces in Langfuse (optional)

The organization service can send a trace of every call on a company key, and of every chat in the company's chat audit, to a [Langfuse](https://langfuse.com) project. It needs the organization service, and it stays off until `org.langfuse.url` is set. Set:

| Value                    | What it is                                                              |
| ------------------------ | ----------------------------------------------------------------------- |
| `org.langfuse.url`       | The Langfuse address, such as `https://langfuse.northwind.example.com`. |
| `org.langfuse.publicKey` | The project's public key, `pk-lf-...`. It is not a secret.              |

Store the project's secret key in the organization service's secret under the key named by `org.secretKeys.langfuseSecretKey`, `langfuse-secret-key` by default. Without it the service starts with traces off and says so in its log. The address must use HTTPS. The chart's NetworkPolicy already lets the service reach port 443 outside `networkPolicy.blockedEgressCidrs`.

What a trace holds:

- A call on a company key: who made it (the e-mail), the coding agent or chat, the provider, the model, the tokens, the cost, the start and end, and whether it failed and why. A call that failed at the provider shows as an error with the status it answered.
- A chat: who, the coding agent, the device kind, and for each message its time, model, cost, how many files it carried and which tools it ran. A message on a company key carries no cost here, since its call already did.
- Never a conversation's text, a chat title or place, a file name, a tool's input or output, or a secret. Nothing from an incognito chat or an incognito call is sent.
- Traces leave as OpenTelemetry spans to Langfuse's `/api/public/otel/v1/traces`, so Langfuse 3 and 4 both take them. Each chat message is sent once, when the service first stores it.
- Traces leave in the background in batches. When Langfuse is down or refuses a batch, the batch is dropped and the log says how many spans were lost; a call or a chat upload never waits for Langfuse.
- Langfuse keeps its copy under its own retention. The chat retention in Pólen's privacy policy does not reach it.

## Account list for an external directory (optional)

The organization service can answer a read-only list of its accounts to an external system, such as an HR tool that looks for accounts left behind after someone leaves. It stays off until the key exists. Store a random key in the organization service's secret under the key named by `org.secretKeys.colmeiaApiKey`, `colmeia-api-key` by default, and restart the organization service, which reads it at start. Without it every call is refused.

The gateway serves `GET /gateway/internal/colmeia/users` and the caller sends the key in `x-api-key`. The gateway only checks that a key is present. The organization service compares it in constant time and answers 401 for a wrong key. The answer is `{"users":[{"id","email","name","active"}]}`, one entry per person, disabled people with `active: false`, company agents left out. Nothing is written. The caller must reach the gateway's public address, so any access layer in front of it needs a rule for that path.

## Areas and managers from an external directory (optional)

An HR tool can keep each person's area group and manager in step with its own records. Pólen only changes the groups it created for this, marked as managed by the directory. Groups an admin made by hand, and the models, limits and connectors they open, are never touched.

- **Push.** Store a random key under `org.secretKeys.colmeiaDirectoryKey` (`colmeia-directory-key`). The HR tool sends `PUT /gateway/internal/colmeia/directory` whenever someone joins, leaves or changes area or manager, with that key in `x-api-key` and the body `{"people":[{"email","area","managerEmail"}]}`, every person it knows, at most 5,000. For each person with an account, Pólen puts them in the group named `org.colmeia.groupPrefix` followed by the area, creating it when needed, and takes them out of any other managed group. People with an account who are not in the list leave every managed group. A managed group that no longer matches an area and has no members is removed. The manager becomes the person named by `managerEmail` when that person has an active account, or none. A change that would make a loop is skipped. When a group with the same name was made by hand, the person is left where they are and the answer counts a conflict. The answer is `{"applied":{matched,groupsCreated,groupsRemoved,membersAdded,membersRemoved,managersChanged,nameConflicts}}`. Every change reaches the audit log from "Colmeia" and the directory feed.
- **A list that looks wrong.** An empty list answers 400. A list that would leave more than 10 people, and more than a fifth of those who have one today, without an area or without a manager answers 409 with `{"error":"too_many_changes",areasLost,areasMoved,managersLost}`. So does a list that would move more than 10 people, and more than half of those with an area, to another area, which is what a change in the levels of the HR tree looks like. Nothing changes, and the refusal goes to the service log. Disabled accounts do not count. Renaming one team passes.
- **People who sign in later.** Only people with an account are placed, so someone who signs in for the first time waits for the next push. The HR tool sends the whole list again on a timer, so that wait is short.

## Notifications on the phone

The gateway can send a Web Push notification when a person's computer needs their OK. To turn it on:

1. Make a key pair once: `npx web-push generate-vapid-keys`.
2. Add the private key to the gateway secret as `vapid-private-key`.
3. Set `push.publicKey` to the public key and `push.subject` to a contact for the push services, such as `mailto:it@northwind.example.com`.

People then turn notifications on per device from the Approvals screen. On iPhone and iPad, Pólen must first be added to the Home Screen. Notifications say only what kind of request is waiting and in which chat, never the command. Changing the key pair turns notifications off on every device until people turn them on again.

## Notices to a company phone app (optional)

A company with a phone app of its own can also send short notices to it through a notice service it runs. Pólen sends one when:

- a request waits for the person's OK, except in an incognito chat;
- a scheduled task finished or failed;
- someone mentioned the person in the Drive or replied to their comment.

It needs the organization service, and it stays off until `org.phoneNotices.url` is set. Set:

| Value                       | What it is                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `org.phoneNotices.url`      | The address of the notice service, such as `http://notices.northwind.svc:3001`.                         |
| `org.phoneNotices.audience` | The audience of the service account token Pólen signs in with. The chart refuses an address without it. |
| `org.phoneNotices.appName`  | What people call the phone app, such as `Compass`. Pólen says it when a widget needs the app.           |

For an address inside the cluster, add a rule for it to `org.egress`.

For each notice the organization service sends `POST /v1/notices` with `Authorization: Bearer <token>` and this body:

```json
{
  "id": "task_finished:run_northwind",
  "to": ["ada@northwind.example.com"],
  "title": "Task finished",
  "body": "Open it to see the result.",
  "url": "https://polen.northwind.example.com/c/chat_1"
}
```

- The token belongs to the organization service's service account, lasts an hour and is renewed by the cluster. The notice service checks it with the Kubernetes API or the cluster's public keys, so no shared key is needed.
- The `id` names the event. The notice service should drop a repeat by `id` and person together, never by `id` alone: one event can come in several calls with different people, one per language and reason.
- Only active people in `allowedDomains` get a notice, and never for something they did themselves. The text is in the person's language.
- A notice never says what the request, the task, the chat or the file is, nor who wrote. The `url` opens the page that does.
- The notice leaves in the background, once. When the service is down, the notice is lost, the log says so and nothing else waits for it.

### Widgets on the phone

The same service carries the widgets people put on their phones, for the people with the `polen-phone-widgets` flag. Pólen reads the connector and seals what the widget shows for each phone; the service only keeps the last box of each phone and cannot open it. It answers three calls, signed in the same way:

| Call                      | Body                                                             | Answer                                                                      |
| ------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `POST /v1/widgets/phones` | `{"to": ["ada@northwind.example.com"]}`                          | `{"phones": [{"email", "key", "platform": "ios" or "android", "readAt"}]}`  |
| `PUT /v1/widgets/<id>`    | `{"to": "ada@northwind.example.com", "boxes": [{"key", "box"}]}` | `{"kept": 1}`. The boxes take the place of the earlier ones of that widget. |
| `DELETE /v1/widgets/<id>` | None                                                             | `204`                                                                       |

- `key` is the X25519 public key the app made on that phone, raw, in base64url. The private key never leaves the phone.
- `readAt` says when that phone last fetched its boxes. Pólen stops reading for a phone that has been quiet for 3 days.
- `box` is `{"epk", "nonce", "ct"}`, all in base64url. The key comes from X25519 between `epk` and the phone, then HKDF-SHA256 with `epk` and the phone's key as salt and `phone-widget-v1` as info. `ct` is AES-256-GCM with the tag at the end, and `epk` followed by the widget's id as additional data.
- Inside, the app finds JSON with `schemaVersion`, `id`, `title`, `state` (`active` or `stopped`), `problem` and `view`: the texts, numbers and https links of each of the three sizes (`WidgetBoxContent` in `packages/shared/src/widget`).

A widget reads while the person's computer sleeps, so only the organization service can feed it. It already calls the company connectors with Pólen's identity or a company credential. A connector where each person signs in with their own account works in chats only, because their sign-in stays on their computer. To let such an app fill widgets too:

1. Make the app accept Pólen's identity token at its MCP address, as [The agent's own identity](#the-agents-own-identity) says how to check one: `iss` is `<publicOrigin>/org`, `aud` is the connector's address, `sub` is the person and never starts with `agent:`, and `email` says whose data to show. It lives 5 minutes. For this token, offer and run only tools that read.
2. For an app inside the cluster, add its pods to `org.identityKeyReaders`, so it can fetch the keys, and to `org.egress`, so the service can reach it.
3. In the connector's ⋯ menu, set the address for widgets, such as `http://requests.requests.svc:3000/mcp`. The audience stays the connector's own address.

Pólen lists the tools at that address before each reading and refuses one without `readOnlyHint`.

## Opening Pólen from a phone app (optional)

A phone app or a home screen widget can open a new chat with the message box ready:

- `/?compose=type` puts the cursor in the message box.
- `/?compose=dictate` starts the dictation, as if the person had tapped the microphone. It does this only inside the app whose user agent has the text in `phoneApp.userAgent`. In any other browser, or when dictation is not ready on that device, it only puts the cursor in the message box, so a link from another site never opens the microphone.
- `/?compose=share` waits for text and files the person shared into the app, puts the text in the message box and attaches the files. It also works only inside that app; anywhere else it puts the cursor in the message box.

The same three work at `/c/<id>`, the address of a chat that is already going: `/c/<id>?compose=share` attaches what was shared to the message box of that chat.

For `share`, the page tells the app it is ready with `window.ReactNativeWebView.postMessage('{"type":"polen-share-ready"}')`. The app then dispatches `polen-shared-content` events on `window`, each with one part in `detail`, in this order:

| `detail`                                                            | What it is                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `{ "kind": "text", "text": "..." }`                                 | Text or a link for the message box.                                      |
| `{ "kind": "file", "name": "plan.pdf", "mime": "application/pdf" }` | A file starts here.                                                      |
| `{ "kind": "chunk", "base64": "..." }`                              | The next piece of that file. Pieces of about 512 KB keep the page quick. |
| `{ "kind": "end" }`                                                 | Nothing else comes. The files go up now, with the usual limits.          |

Pólen takes `compose` out of the address as soon as it reads it, so going back or reloading does not start again. Nothing is sent: the person always sends the message. The user agent is not a proof of who is asking, and nothing else depends on it.

So the app can offer those chats, the page tells it which ones the person has. It sends `window.ReactNativeWebView.postMessage('{"type":"tools-app-recents","items":[...]}')` when the list changes, with at most 30 items, the last one to move first:

| Field   | What it is                                                                            |
| ------- | ------------------------------------------------------------------------------------- |
| `id`    | The id of the chat, for `/c/<id>?compose=share`.                                      |
| `title` | Its title. Temporary and archived chats stay out.                                     |
| `at`    | When it last moved, in milliseconds, rounded down to the minute.                      |
| `state` | `waits` when it waits for the person, `works` when it works. Left out in other cases. |

When the person puts a widget on the phone inside that app, the page asks the app to add it to the home screen:

1. The page sends `window.ReactNativeWebView.postMessage('{"type":"polen-widget-on-phone","id":"...","title":"..."}')`. `id` is the id of the box in [Widgets on the phone](#widgets-on-the-phone).
2. An app that can add it, as Android lets one do, opens the system dialog and dispatches a `polen-widget-adding` event on `window`, with `{ "id": "..." }` in `detail`.
3. With no event in 600 ms, the page shows the steps to add it by hand.

## Desktop app downloads (optional)

The web offers the desktop app from Computers and phone. Its buttons open `/gateway/desktop/download/<file>`, and only a signed-in person gets a file. Without the company Drive, the gateway sends them to the public release on GitHub, which only answers while the repository is public.

With the Drive, the installers come from the Drive's own bucket, so nobody needs access to the repository:

1. Make a role for the `desktop-publish` workflow, assumed through GitHub's OIDC, that may only `s3:PutObject` under `<blob prefix>desktop-releases/` in the Drive bucket.
2. Set the repository variables `DESKTOP_RELEASE_ROLE_ARN` and `DESKTOP_RELEASE_BUCKET`, and `DESKTOP_RELEASE_PREFIX` when the Drive uses a blob prefix.
3. Publish a release, or run `desktop-publish` by hand with the tag of the latest one.

The Drive reads the files with the role it already has and gives the gateway a ten-minute signed link for each download.

## How a visit works

1. A person opens the address. Without a session the gateway sends them to the provider and back to `/gateway/callback`.
2. On the first visit the gateway creates the person's `<computer>-keys` secret, Service and StatefulSet from the template in the chart's ConfigMap, and opens the web app from its own copy of the build while the computer starts.
3. When the pod is ready, the gateway forwards every request, server-sent event stream and WebSocket to it, with a fresh identity header signed with that computer's key. The engine refuses anything else.
4. After `computers.idleMinutes` without traffic, the gateway scales the computer to zero. Its volumes and secret stay. The next visit scales it back to one.
5. A computer with a scheduled task wakes two minutes before the task, and none stops while a task or an answer is still running. Each computer tells the gateway, once a minute, when its next task is and whether it is busy; the gateway keeps the next time in the `polen.dev/next-task` annotation of the computer's StatefulSet, and still writes the older `moss/next-task` next to it.

Computer names come from a hash of the issuer and the person's subject, so they do not reveal the email.

## Upgrading

Push new image tags, change them in your values and run `helm upgrade`. The gateway restarts with the new computer template. New computers use it at once. An existing computer gets it the next time it wakes after sleeping: the gateway sees the template changed and replaces the pod template before starting it. A computer that is in use keeps running its current version until then, so nobody loses a session to an upgrade. Volumes and secrets never change in an upgrade.

With `computers.handover.enabled`, a computer in use moves to the new version by itself, without going down. Its pod has a second engine container. After an upgrade the gateway changes the image of the container that is free, in the running pod, and asks it to take over once it is up. The new engine waits for the one in use to have nothing going on, and the requests that arrive in that instant wait too. `docs/architecture.md` says how, under "Changing the engine without going down".

- A computer gets the second container the next time it starts, so the first upgrade with it on still restarts each computer once: when it sleeps, after five minutes with no request, or when the person presses "Update now". An open tab keeps a computer in use, so for someone who never closes it that button is the only way to this first restart.
- The gateway leaves ten minutes between two changes of the same computer, and thirty before it tries a version that did not open again.
- Only the engine's image changes in place. When anything else in the pod template changes, or the new engine needs a newer workbench than the one running, the computer restarts after five minutes with nobody using it, as without handover.
- The new version runs on the same database, so a migration only adds, and going back one version works. A computer that still has the previous version in its free container goes back to it without starting it again.
- The gateway's role needs `get` on pods and `patch` on services in the computers' namespace. The chart sets both.

## Network policy

With `networkPolicy.enabled` (the default), each computer:

- accepts traffic only from the gateway pods, on the engine port;
- can reach DNS, the gateway, and the internet, except the private, link-local and carrier-grade ranges in `networkPolicy.blockedEgressCidrs`. That list blocks other pods and the cloud metadata address.
- can reach the company apps listed in `computers.internalHosts`, on their port only.

The gateway itself is not restricted: it needs the Kubernetes API, the computers and the identity provider.

### Company apps inside the cluster

A company app that runs in the same cluster, behind a public name that only the company network can open, can be reached from the computers without going out to the internet. List it in `computers.internalHosts`:

```yaml
computers:
  internalHosts:
    - host: wiki.northwind.example.com
      service: wiki-web
      namespace: wiki
      port: 3000
      podLabels:
        app: wiki-web
```

The engine then sends every request a connector or a model connection makes to `https://wiki.northwind.example.com` (port 443) to `http://wiki-web.wiki.svc:3000` instead, with `Host` and `X-Forwarded-Host` set to the public name and `X-Forwarded-Proto` set to `https`. The person's browser still opens the public name, so the app's sign-in page, its OAuth issuer and the audience of its tokens stay the same. The app must trust those forwarded headers, as it does behind its load balancer.

The chart adds an egress rule from the computers to the pods with `podLabels` in `namespace` on `port`, which must be the port the pods listen on and the port of the service. The app's own namespace must also let the computers in: pods labelled `app.kubernetes.io/name: polen-computer` in the release namespace. Code a person runs on a computer shares the engine's network, so it can reach that port too; the app's own sign-in still guards every page, as it does for anyone on the company network.

## Removing a person's computer

```sh
kubectl -n polen delete statefulset <computer>
kubectl -n polen delete service <computer>
kubectl -n polen delete pvc home-<computer>-0 work-<computer>-0
kubectl -n polen delete secret <computer>-keys
```

Their next sign-in starts a fresh computer.

## Running it on one computer

To try the gateway, the organization service and the Drive together without Kubernetes, start each person's engine in server mode on its own port and give the gateway `POLEN_COMPUTERS=local` with the list of people in `POLEN_LOCAL_COMPUTERS`:

```sh
POLEN_PUBLIC_ORIGIN=http://127.0.0.1:8080
POLEN_COMPUTERS=local
POLEN_LOCAL_COMPUTERS='[
  { "email": "ada@northwind.example.com", "sub": "1001", "name": "moss-ada", "url": "http://127.0.0.1:4601", "displayName": "Ada" },
  { "email": "grace@northwind.example.com", "name": "moss-grace", "url": "http://127.0.0.1:4602" }
]'
```

Each person signs in to their own computer by email, and the organization service and the Drive learn from the gateway who owns each one. Someone not on the list signs in but gets no computer. The gateway refuses to start in this mode unless both its public origin and its sign-in issuer (`POLEN_OIDC_ISSUER`, a stand-in provider for the test) are plain `http` on `127.0.0.1`, `localhost` or `[::1]`, so it cannot run with a real provider or a public address. The chart never sets it. For a desktop to reach the company's AI in this setup, give the organization service `POLEN_ORG_PUBLIC_URL` with the gateway's local address; outside this machine it must be `https`. Each engine needs the keys a real computer gets in its keys secret, derived from the gateway's masters for its own name: `POLEN_IDENTITY_KEY`, `POLEN_DRIVE_KEY` and `POLEN_ORG_KEY`.

### The whole thing with one command

`pnpm local:cloud` starts all of it on this machine, for trying a change end to end before it goes to a cluster. It needs Node and PostgreSQL (`initdb`, `pg_ctl` and `createdb` on the `PATH`, or their folder in `POLEN_PG_BIN`). It uses no Docker, no build and no cloud account.

It starts:

- a PostgreSQL of its own, with no password, listening only on `127.0.0.1` and on no Unix socket, with the databases of the organization service and the Drive;
- a stand-in sign-in provider that lists the people and signs in whoever you pick;
- the organization service, the Drive, the document rooms, one engine in server mode for each person, the gateway in local mode and the web app;
- a stand-in model that answers as an OpenAI-compatible API.

Open `http://127.0.0.1:7400` and sign in as one of the people. The first one is the company admin. To try the company's AI, add an OpenAI-compatible connection in the company settings with the base URL `https://models.example.com/v1` and any key. The organization service, and only the copy that this command starts, sends that host to the stand-in model, so the key check and the proxy run as they do in production. Each answer counts 1,200 tokens in and 800 out, or fewer out when the request caps the answer, so a small spending limit is reached in a few messages.

| Variable                   | Default             | What it sets                                                           |
| -------------------------- | ------------------- | ---------------------------------------------------------------------- |
| `POLEN_LOCAL_CLOUD_PEOPLE` | `ada,bruno`         | The people, as names before `@northwind.example.com`                   |
| `POLEN_LOCAL_CLOUD_PORT`   | `7400`              | The first port. The others follow it, and the engines start at `+10`   |
| `POLEN_LOCAL_CLOUD_DIR`    | `.moss-local-cloud` | Where the keys, the database, the Drive files and the logs are kept    |
| `POLEN_PG_BIN`             |                     | The folder of the PostgreSQL programs, when they are not on the `PATH` |

The keys are random on the first run and kept in that folder, so chats, company settings and the Drive survive a restart. What the gateway keeps does not: outside Kubernetes it holds sign-ins, linked desktops and removed-access marks in memory, so everyone signs in again and every desktop links again. Delete the folder to start over. Ctrl+C stops every process and the database. If one of them stops on its own, the command stops the rest and names the log to read.
