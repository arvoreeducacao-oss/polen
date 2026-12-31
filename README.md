<p align="center">
  <img src="packages/shared/brand/icon-512.svg" alt="" width="96">
</p>

<h1 align="center">Pólen</h1>

<p align="center"><b>An AI assistant with no vendor lock-in.</b></p>

https://github.com/user-attachments/assets/188f98ee-4ee3-439a-9111-6a0da9f6bf81

- **Bring any AI.** An API key, the Claude or ChatGPT plan you already pay for, or a model running on your own computer.
- **Switch in the middle of a chat.** The next AI picks up with the whole history. When a plan hits its limit, Pólen can switch by itself.
- **Do the whole job in one place.** Projects, artifacts, deep research, voice, and a coding agent that asks before it runs a command.
- **Keep what is yours.** Pólen runs on your computer or on your own server. Your chats and keys are saved there, and you can export everything as Markdown.

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer and [pnpm](https://pnpm.io) 10. Then:

```sh
git clone https://github.com/arvoreeducacao-oss/polen
cd polen
pnpm install
pnpm local
```

Open the link it prints, connect an AI and start chatting. The link signs you in once, and your data is saved in `~/.moss`.

- **Desktop app**: [download it](https://github.com/arvoreeducacao-oss/polen/releases/latest) for macOS (Apple silicon), Windows or Linux, or build it with `pnpm desktop`. [More about the desktop app](docs/desktop.md).
- **For a team, on a server**: with [Docker](docs/docker.md) on one machine, or on [Kubernetes](docs/deploy.md).

## Learn more

[How it is built](docs/architecture.md) · [How it looks](docs/design.md) · [Working on Pólen](AGENTS.md)

## License

[Apache-2.0](LICENSE)
