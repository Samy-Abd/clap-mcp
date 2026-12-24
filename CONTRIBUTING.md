# Contributing

[Version française](docs/fr/contribuer.md)

## Set up

```sh
git clone https://github.com/Samy-Abd/clap-mcp
cd clap-mcp
npm ci
npm run lint
npm test
```

You need Node.js 20 or later. You do not need a Refract account: tests replace the network with simulated responses and fake tokens.

| Command | Use |
| --- | --- |
| `npm run lint` | Syntax check, then ESLint. |
| `npm test` | All `test/*.test.js` files, two at a time. |
| `node --test test/export-data.test.js` | One test file. |
| `npm run test:coverage` | Tests with a coverage report. |
| `npm run check:live` | Read-only check on a real account. Read [the guide](docs/live-check.md) first. |

## Rules

- Never commit a token, a real title from an account or a state directory.
- Never call the real Refract API from a test.
- Change a test only when the intended behavior changes. Test new behavior and its failures.
- In tests, wait for a condition with a time limit. Do not rely on a short fixed delay.
- Update the English and French pages together. English is the main version.
- Write every text shown to people as `t('English', 'Français')` from `src/language.js`. `test/language.test.js` checks this.
- Add a line to the [changelog](CHANGELOG.md) for any change users can notice.

[Architecture](docs/architecture.md) explains the code and how to add a tool.

## Pull requests

Work on a branch and open a pull request against `main`. CI runs lint and tests on Node.js 20, 22 and 24, on Linux and Windows. It also audits dependencies, measures coverage and builds the Docker image. Wait for every check to pass before merging.

Report vulnerabilities privately, as described in the [security policy](SECURITY.md).
