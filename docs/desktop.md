# The desktop app

The desktop app is the engine and the interface in one window. It works without a server, keeps its data in `~/.moss`, the same folder `pnpm local` uses, and can use the official CLIs already signed in on the computer.

## Run it from the source

```sh
pnpm install
pnpm desktop
```

`pnpm desktop` builds the interface, stages the app in `apps/desktop/stage` and opens it. After the first build, `pnpm --filter @polen/desktop start` opens the staged app again without rebuilding.

## Make an installer

```sh
pnpm --filter @polen/desktop package
```

This turns the staged app into an installer in `apps/desktop/release`.

On macOS the installer is signed and notarized only when these variables are set. Without them it stays unsigned.

| Variable                               | What it is                                 |
| -------------------------------------- | ------------------------------------------ |
| `CSC_LINK`, `CSC_KEY_PASSWORD`         | A Developer ID Application certificate     |
| `APPLE_API_KEY`                        | The path to an App Store Connect `.p8` key |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | The id and the issuer of that key          |

The desktop workflow sets them from the repository secrets, on macOS only.

## Release it from a fork

Push a tag such as `v1.2.3`. The desktop workflow builds the app for macOS, Windows and Linux and puts the installers in a draft release, which you publish by hand. [How releases and update notices work](architecture.md#desktop-releases).
