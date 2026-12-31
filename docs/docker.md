# Running the web version with Docker

The web version can run on one machine with Docker instead of Kubernetes. The gateway talks to the Docker Engine through its socket and gives each person their own Pólen computer, created on their first sign-in, from the same images the Helm chart uses. A computer starts when its person arrives, stops after `POLEN_IDLE_MINUTES` without use, and wakes a little before a scheduled task, as it does in Kubernetes.

`deploy/compose` holds a Compose file with the gateway, the organization service, its PostgreSQL and OpenBao. This page uses the fictional company Northwind and `polen.northwind.example.com`. [Deploying the web version](deploy.md) covers Kubernetes and explains each piece in more depth.

## What runs

| Piece      | Container                              | Image                                | What it holds                                                                      |
| ---------- | -------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------- |
| Gateway    | `gateway`                              | `deploy/docker/gateway.Dockerfile`   | Sign-in, the proxy, starting and stopping computers. The only one with the socket. |
| Org        | `org`                                  | `deploy/docker/org.Dockerfile`       | People, groups, admins, the company's rules, and the identity it signs for agents. |
| PostgreSQL | `postgres`                             | `postgres:17-alpine`                 | The organization service's database.                                               |
| OpenBao    | `openbao`                              | `openbao/openbao`                    | Optional. Trades an agent's Pólen identity for short-lived credentials.            |
| Engine     | `<computer>`, one per person           | `deploy/docker/computer.Dockerfile`  | The engine, the interface and the official CLIs.                                   |
| Workbench  | `<computer>-workbench`, one per person | `deploy/docker/workbench.Dockerfile` | Where the agent's commands and terminals run. No CLI, no secret.                   |

Each computer keeps the contract of the chart:

- The engine runs as user 1000 in the socket group 2000, with every capability dropped.
- The workbench starts as root under `tini` with only `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `KILL`, `SETGID` and `SETUID`, and runs the agent's commands as user 1000 through `setpriv`.
- Both have a read-only root file system, `no-new-privileges` and Docker's default seccomp profile. Neither is privileged, and neither sees the Docker socket.
- The workbench shares the engine's network, as the two containers of a pod do.
- Volumes: `<computer>-home` holds the engine's `/home/moss` and `<computer>-work` holds the workbench's `/work`. They stay when the computer stops. `<computer>-run` is a 1 MiB in-memory volume for the workbench socket in `/run/polen-workbench`, which only group 2000 can open. It goes away when the computer stops, with each container's `/tmp`.
- With the organization service, `<computer>-identity` is a 1 MiB in-memory volume at `/var/run/polen/identity`, owned by user 1000 with mode `0700`. The engine writes the agent's identity tokens there, and the workbench sees it read-only. It goes away when the computer stops.

## Before you start

- A Linux machine with Docker Engine 25 or newer and Compose v2. Docker Desktop works for trying it.
- A DNS name, a TLS certificate and a reverse proxy that keeps WebSocket and server-sent event connections open. The gateway listens on `127.0.0.1:8080` only.
- A sign-in client, as in [step 2 of the Kubernetes guide](deploy.md#2-create-the-sign-in-client), with the redirect URI `https://polen.northwind.example.com/gateway/callback`.

The gateway can create containers, so access to the Docker socket is the same as root on the machine. Keep this machine for Pólen, and never give the socket to another container.

## 1. Build the images

From `deploy/compose`:

```sh
docker compose build
docker compose --profile images build
```

The first command builds the gateway and the organization service. The second builds the computer and workbench images, which the gateway starts by itself and Compose never runs. To pull published images instead, set `POLEN_GATEWAY_IMAGE`, `POLEN_ORG_IMAGE`, `POLEN_COMPUTER_IMAGE` and `POLEN_WORKBENCH_IMAGE` in `.env`. The gateway pulls the computer and workbench images on the first start when the machine does not have them; for a private registry, pull them once with `docker pull`.

## 2. Configure

```sh
cp env.example .env
chmod 600 .env
```

Fill in the address, the allowed domains, the admins and the sign-in client. Then generate each key with `openssl rand -base64 32`: `POLEN_SESSION_KEY`, `POLEN_IDENTITY_MASTER_KEY`, `POLEN_ORG_MASTER_KEY` and `POLEN_ORG_SECRET_KEY`. Use `openssl rand -hex 24` for `POLEN_DATABASE_PASSWORD`. [Step 3 of the Kubernetes guide](deploy.md#3-create-the-gateway-secret) says what each key protects. Set `DOCKER_GID` to the group that owns the socket, from `stat -c %g /var/run/docker.sock`, or `0` on Docker Desktop.

## 3. Start

```sh
docker compose up -d
```

Point your reverse proxy at `127.0.0.1:8080`. With Caddy, for example: `caddy reverse-proxy --from polen.northwind.example.com --to 127.0.0.1:8080`. The people in `POLEN_ADMINS` are the company's admins.

## The network

Every computer joins `polen-computers`, an internal Docker network with no route out. On it, a computer reaches the gateway and the organization service, and nothing else. The gateway refuses to start a computer when that network is missing or is not internal.

| Network           | Who is on it                                     | Route out                                          |
| ----------------- | ------------------------------------------------ | -------------------------------------------------- |
| `polen-computers` | Computers, the gateway, the organization service | None                                               |
| `polen-egress`    | The gateway and the organization service         | Yes, for the sign-in provider and the AI providers |
| `polen-database`  | The organization service and PostgreSQL          | None                                               |
| `polen-vault`     | OpenBao and the organization service             | None                                               |

A network profile opens more for computers. Each profile names Docker networks a computer joins next to `polen-computers`. The Compose file defines two:

- `internet` joins `polen-internet`, a network you create, with a route out.
- `vault` joins `polen-vault`, so the computer reaches OpenBao.

Every computer gets the profile in `POLEN_DEFAULT_NETWORK_PROFILE`, which is empty, so computers start closed. A closed computer cannot reach the model providers, so the CLIs and API connections only work once you open the `internet` profile:

```sh
docker network create --opt com.docker.network.bridge.name=polen-internet polen-internet
```

Then set `POLEN_DEFAULT_NETWORK_PROFILE=internet` in `.env` and run `docker compose up -d` again. Running computers join and leave networks within a minute, without a restart.

`polen-internet` also reaches your private network, which the Kubernetes network policy blocks. Block new connections from it to private ranges on the host:

```sh
for range in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  sudo iptables -I DOCKER-USER -i polen-internet ! -o polen-internet -d "$range" -m conntrack --ctstate NEW -j REJECT
done
```

Save the rules with your distribution's tool so they survive a restart. To give computers a company app or a database, create a network with it and add a profile in `POLEN_DOCKER_NETWORK_PROFILES` in `compose.yaml`, for example `"reports": ["polen-internet", "polen-vault", "northwind-reports"]`.

## Company agents

An admin picks each company agent's image, work disk and network profile from closed lists. The gateway reads the lists from `computer-options.json`, mounted at `/etc/polen/computer-options.json`:

```json
{
  "agentImages": { "data-tools": "registry.northwind.example.com/agent-data-tools:1.4.0" },
  "networkProfiles": ["internet", "vault"],
  "maxDiskGi": 500
}
```

The organization service shows the same lists to admins. Set `POLEN_AGENT_IMAGES` in `.env` to the image keys, separated by commas, such as `data-tools`. The profiles are `internet` and `vault`; when you add a profile to `POLEN_DOCKER_NETWORK_PROFILES`, add it to the file and to `POLEN_ORG_NETWORK_PROFILES` too.

- **Image**: replaces only the workbench image. The engine keeps the release image. A key that is not in the file gives the default workbench. A running agent gets the new image when it next starts, or once it has been idle for 5 minutes.
- **Network profile**: must be in the file and in `POLEN_DOCKER_NETWORK_PROFILES`; any other value gives the default profile. A change applies at once: the gateway connects or disconnects the agent's engine, so a profile taken away closes that path before the agent's next step.
- **Work disk**: kept with the agent's record, but Docker's local volumes cannot hold a size, so the machine's disk is the limit, as for people.
- **Identity**: the engine writes one token per audience the admin allows to `/var/run/polen/identity/<audience>.jwt`, renews it, and removes it when the admin takes the audience away. The agent's commands read it from the same path. OpenBao below accepts it.

People's computers always get the defaults.

Computers share `polen-computers`, so one computer can reach another's port. The engine refuses every request not signed with its own key, which only the gateway holds, except the few links that carry their own signature, such as previews and sign-in callbacks. In Kubernetes the network policy also closes that path.

## OpenBao (optional)

OpenBao lets an agent trade the identity Pólen signs for it for credentials that expire on their own, such as a read-only database user that lasts 15 minutes. OpenBao reads the organization service's public keys over `polen-vault`, so nothing opens to the internet.

Initialize and unseal it once, and keep the unseal key and the root token out of the machine:

```sh
docker compose exec openbao bao operator init -key-shares=1 -key-threshold=1
docker compose exec openbao bao operator unseal
```

OpenBao seals itself on every restart; unseal it again with the same command. Then turn on sign-in with Pólen identities, and add a role for an agent:

```sh
docker compose exec -e BAO_TOKEN -e POLEN_ROLE=northwind-reports -e POLEN_AUDIENCE=openbao \
  -e POLEN_SUBJECT=agent:<agent id> -e POLEN_POLICIES=reports-read openbao sh /openbao/configure.sh
```

`configure.sh` enables the JWT method at `auth/polen`, reads the keys from `http://org:8091/org/.well-known/jwks.json`, and accepts tokens whose issuer is `http://org:8091/org`. When the organization service has `POLEN_ORG_PUBLIC_URL`, the issuer is that address followed by `/org`: pass it as `POLEN_ISSUER`. The role accepts only tokens for `POLEN_AUDIENCE` whose subject is the agent, and its OpenBao token lasts 15 minutes. Running the script again updates the settings.

For a read-only database user, use OpenBao's database secrets engine with a role whose statements grant only `SELECT` and whose `default_ttl` is `15m`, and a policy that lets the agent's role read it. Give the agent's computer a profile with `polen-vault` and the database's network.

## What the gateway keeps

The `gateway-state` volume holds:

- One record per computer: its owner, when it was last used, its next task, the image, disk and profile an admin chose for an agent, and the master key of its key store, made at random with the computer. Never delete a record while the computer's `home` volume should stay readable: without it the stored API keys cannot be decrypted. Back up this volume with the computers' volumes.
- Sign-ins, linked desktops and removed-access marks, so a restart signs nobody out.

Run one gateway per machine. The records are files that only that gateway writes.

## Sizes

| Variable                           | Default | What it sets                                |
| ---------------------------------- | ------- | ------------------------------------------- |
| `POLEN_DOCKER_ENGINE_MEMORY_MB`    | `2048`  | Memory limit of each engine container       |
| `POLEN_DOCKER_WORKBENCH_MEMORY_MB` | `4096`  | Memory limit of each workbench container    |
| `POLEN_DOCKER_WORKBENCH_PIDS`      | `2048`  | Processes a workbench may run at once       |
| `POLEN_IDLE_MINUTES`               | `30`    | Minutes without use before a computer stops |

Docker's local volumes have no size limit, so the disk of the machine is the limit for `home`, `work` and `/tmp`. Watch it with `docker system df -v`.

## Gateway settings

The Compose file sets these for you. To run the gateway another way, give it:

| Variable                               | Meaning                                                                                         |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `POLEN_COMPUTERS=docker`               | Start computers with Docker.                                                                    |
| `POLEN_DOCKER_SOCKET`                  | The Docker socket. Default `/var/run/docker.sock`.                                              |
| `POLEN_DOCKER_STATE_DIR`               | Where the gateway keeps its records. Default `/var/lib/polen-gateway`.                          |
| `POLEN_DOCKER_COMPUTER_IMAGE`          | The computer image.                                                                             |
| `POLEN_DOCKER_WORKBENCH_IMAGE`         | The workbench image.                                                                            |
| `POLEN_DOCKER_NETWORK`                 | The internal network every computer joins. The gateway must be on it too.                       |
| `POLEN_DOCKER_GATEWAY_URL`             | The gateway's address on that network, such as `http://gateway:8080`.                           |
| `POLEN_DOCKER_NETWORK_PROFILES`        | JSON from profile name to the networks it adds, such as `{"internet":["polen-internet"]}`.      |
| `POLEN_DOCKER_DEFAULT_NETWORK_PROFILE` | The profile every computer gets. Empty keeps them closed.                                       |
| `POLEN_DOCKER_GITHUB_CLIENT_ID`        | Client id of the GitHub app for publishing from the cloud. Only the engine gets it.             |
| `POLEN_DOCKER_INTERNAL_HOSTS`          | Company apps the engine sends to an internal address, as `host=http://address:port`, by commas. |
| `POLEN_COMPUTER_OPTIONS`               | The lists of agent images and profiles. Default `/etc/polen/computer-options.json`. Optional.   |

Computers reach the organization service and the Drive at the gateway's own `POLEN_GATEWAY_ORG_URL` and `POLEN_GATEWAY_DRIVE_URL`, so those must be addresses on the internal network.

## Removing a person's computer

```sh
docker rm -f <computer> <computer>-workbench
docker volume rm <computer>-home <computer>-work <computer>-run
docker compose exec gateway rm /var/lib/polen-gateway/computers/<computer>.json
```

Their next sign-in starts a fresh computer. `docker compose down` cannot remove the networks while computers are attached to them. Remove the computers first with `docker rm -f $(docker ps -aq --filter label=moss/managed-by=moss-gateway)`; their volumes stay. Every container carries both `polen.dev/managed-by=polen-gateway` and the older `moss/managed-by=moss-gateway`, and containers made by an older version carry only the older one, so the command above finds all of them.
