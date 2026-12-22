# CVDD — Client Validation Driven Development

**Acceptance tests that cite the business contract, and notice when a rule changes.**

CVDD is the post-build half of [BCDD](https://github.com/qbitdevz/qbit-BCDD). BCDD keeps the business
contract: the rules (RN) and requirements (REQ) the client agreed to. CVDD turns those rules into
**journeys**: short walkthroughs of one role through the app, each one citing the RN and REQ it proves.

- 📜 **Cites the contract.** A journey can only cite rules that exist and are agreed.
- 🔏 **Seals each rule.** A journey stores a seal of the rule text. If the rule changes in the contract,
  the journey becomes *expired* until a person reviews it and runs `cvdd sellar J-NN`.
- ✅ **Runs in Playwright.** Every journey in `test` mode becomes a test named after the journey, REQ
  and RN. A failure says which rule the client agreed to is no longer met.

The full specification (in Spanish) is [`docs/cvdd.md`](docs/cvdd.md).

> 🚧 **Status: version 0.1.** Journey format, seal, lint and Playwright execution. The guided client
> mission (tour mode) comes in v0.2. The skill's instructions and CLI messages are in Spanish.

## Install

Requires Node.js ≥ 22 (Node 20 is end-of-life, and `npm test` passes a glob to `node --test`, which Node 20 does not expand). The CLI has no runtime dependencies.

1. Copy `skills/cvdd/` into your agent's skills folder (for example `~/.claude/skills/cvdd`,
   `~/.agents/skills/cvdd` or `.pi/skills/cvdd`), or clone this repository and point to it.
2. To run journeys in Playwright, add it to your project:
   ```sh
   npm i -D @playwright/test
   npx playwright install chromium
   ```

There is no installer in v0.1.

## Use

In your project, next to the BCDD contract:

```
bcdd/contrato.md
cvdd/cvdd.yaml                 # contract path, roles, code folder, sin_mision, produccion
cvdd/journeys/<rol>/J-NN.yaml  # one journey per file
```

Mark the screen elements a journey uses with `data-cvdd-id="<ancla>"`.

### Lint

```sh
node skills/cvdd/scripts/cvdd.mjs lint [project folder]
```

Exits with code 1 when a journey cites a missing, unconfirmed or discarded rule, an anchor is not in
the code, a text is too long or uses jargon, `comprobacion` is missing, or a seal no longer matches.
It warns, without failing, when an agreed rule with a screen has no journey nor reason, when data was
proposed by the agent, and when the contract is still a draft. Exit code 2 means wrong usage.

### Seal

```sh
node skills/cvdd/scripts/cvdd.mjs sellar J-01 [project folder]
```

A person runs this after reviewing an expired journey against the new rule. The agent never does.

### Playwright

Use `ejemplos/distribuidora-norte/playwright.config.mjs` as the template: it points `testDir` at
`skills/cvdd/scripts/playwright/` and starts your app with `webServer`.

| Variable | Meaning |
|---|---|
| `CVDD_RAIZ` | Folder that contains `cvdd/` |
| `CVDD_SIEMBRA` | Seeding adapter module (falls back to `siembra` in `cvdd.yaml`) |
| `CVDD_ENTORNO` | Environment URL (falls back to Playwright's `baseURL`) |
| `CVDD_URL_PRODUCCION` | Production URL(s); journeys and seeding refuse to run there |

The seeding adapter exports `crear(journey) → { acceso, id }` and `descartar(id)` (spec §7.2). The
guard fails closed: with no production URL declared, only a local environment is allowed, and a
production setting that is not a valid URL or hostname is an error. It applies even with no adapter.

## Example

`ejemplos/distribuidora-norte/` holds the Annex A example: a BCDD contract, journey J-01 «Un pedido que
supera el crédito espera al encargado» and a small static demo app.

```sh
npm install
npm test              # unit and CLI tests
npm run lint:ejemplo  # 0 errors, 5 expected warnings (draft contract, agent-proposed data, RN without journey)
npm run test:e2e      # J-01 in Playwright against the demo app
```

## Layout

```
docs/cvdd.md                    specification
skills/cvdd/SKILL.md            agent skill
skills/cvdd/scripts/cvdd.mjs    CLI (lint, sellar)
skills/cvdd/scripts/lib/        contract, journey, YAML, seal and lint
skills/cvdd/scripts/playwright/ Playwright runner and seeding guard
ejemplos/distribuidora-norte/   example contract, journeys and demo app
test/, skills/cvdd/tests/       tests
```

## License

MIT. The example contract `ejemplos/distribuidora-norte/bcdd/contrato.md` comes from BCDD, also MIT
(Copyright (c) 2026 BCDD contributors).
