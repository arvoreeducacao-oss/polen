# Contributing

Issues and pull requests are welcome.

```sh
pnpm install
pnpm local
```

Before you open a pull request:

- Branch from `main` as `<area>/<short-slug>` and keep the change small enough to review in one sitting.
- Run the test files you touched and `pnpm lint`. CI runs everything else.
- Write in English. Portuguese lives only in `packages/shared/src/i18n/pt-BR.ts`, and every text on the screen needs both languages.
- Use the fictional company Northwind in examples and tests. Never a real person, company, address or key.
- New production dependencies need a license that `pnpm licenses:check` accepts.

[AGENTS.md](AGENTS.md) has the full rules, for people and for coding agents. By contributing you agree that your work is under the [Apache-2.0](LICENSE) license.
