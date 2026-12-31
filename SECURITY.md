# Security

Pólen runs commands, holds AI keys and reads files, so we take reports seriously.

## Report a vulnerability

Use **Report a vulnerability** in the Security tab of this repository. It opens a private conversation with the maintainers. Please do not open a public issue or pull request for it.

Tell us what an attacker can do, the steps to reproduce it and the version or commit you tested. We credit you in the fix, unless you prefer otherwise.

## Supported versions

Fixes go to `main` and to the next release. Older releases do not get separate fixes.

## What to expect from the design

- Anything that runs a command, writes outside the workspace, sends something out or spends money goes through an approval.
- Secrets never reach a log, an API response, the model or a tool result.
- Outbound requests cannot reach private networks unless the operator allows them.

[docs/architecture.md](docs/architecture.md) explains how each of these works.
