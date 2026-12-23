# CVDD — Client Validation Driven Development

**Acceptance tests that cite the business contract, and notice when a rule changes.**

CVDD is the post-build half of [BCDD](https://github.com/qbitdevz/qbit-BCDD), and it also works **alone**.
With BCDD, the business contract keeps the rules (RN) and requirements (REQ) the client agreed to. Without
it, the rules live in `cvdd/reglas.md`, a table in the same format. Either way CVDD turns those rules into
**journeys**: short walkthroughs of one role through the app, each one citing the RN (and, with BCDD, the
REQ) it proves. `cvdd.yaml` declares which source rules: `fuente: { tipo: bcdd, … }` or
`fuente: { tipo: propia, … }`; nothing is auto-detected.

- 📜 **Cites the contract.** A journey can only cite rules that exist and are agreed.
- 🔏 **Seals each rule.** A journey stores a seal of the rule text. If the rule changes in the contract,
  the journey becomes *expired* until a person reviews it and runs `cvdd sellar J-NN`.
- ✅ **Runs in Playwright.** Every journey in `test` mode becomes a test named after the journey, REQ
  and RN. A failure says which rule the client agreed to is no longer met.

The full specification (in Spanish) is [`docs/cvdd.md`](docs/cvdd.md).

> 🚧 **Status: version 0.5.** Journey format, seal and lint (v0.1); guided tour and client mission on
> the real system (v0.2); evidence, client feedback, «no cumple» reports and `cvdd informe` (v0.3); help
> tours in production (`window.cvdd.ayuda`), «what's new» tours from the contract's changes, PostHog events
> after consent and per-step friction in `cvdd informe --eventos` (v0.4); the naive agent, `cvdd agente`,
> where a model with a browser tries a mission from the plain text alone and CVDD checks the result
> (v0.5: run by hand only, never in CI or against production, key only from `ANTHROPIC_API_KEY`, and the
> test environment's page content is sent to the provider, so use seeded test data). The skill's
> instructions and CLI messages are in Spanish.
>
> ⚠️ **`cvdd agente` has not been run against the real Anthropic API yet.** Its tests use a scripted fake
> model and never touch the network. The first real run is still pending: report what you see.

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

CVDD writes only inside `cvdd/`, plus the `data-cvdd-id` anchors in your interface code. In your project:

```
bcdd/contrato.md               # with BCDD: the contract CVDD reads (never writes)
cvdd/cvdd.yaml                 # fuente, roles, code folder, sin_mision, produccion
cvdd/reglas.md                 # alone (tipo: propia): the rules, same table as BCDD section 3
cvdd/journeys/<rol>/J-NN.yaml  # one journey per file (.yml is read too)
cvdd/siembra.mjs               # seeding adapter (recommended location)
cvdd/playwright.config.mjs     # Playwright config (recommended location)
```

```yaml
fuente: { tipo: bcdd, contrato: bcdd/contrato.md }   # with BCDD
fuente: { tipo: propia, reglas: cvdd/reglas.md }     # alone
```

Mark the screen elements a journey uses with `data-cvdd-id="<ancla>"` (unreadable entries such as broken
symlinks are skipped while searching). `test-results/` and
`playwright-report/` are Playwright output: keep them out of git.

If BCDD splits the contract by module, `cvdd lint` reads the modules and resolves the old IDs a journey cites
through the equivalence table in the index (fixed format since BCDD 0.6.0: `## ID equivalences` with `Previous ID | New ID`,
no chaining, first row wins), with a warning to update the journey ([`docs/cvdd.md`](docs/cvdd.md) §6.3).

Moving from alone to BCDD keeps the rule IDs and the seals: BCDD Adopt reads `cvdd/reglas.md` as its
source (see [`docs/cvdd.md`](docs/cvdd.md) §4.2).

### Lint

```sh
node skills/cvdd/scripts/cvdd.mjs lint [project folder]
```

Exits with code 1 when `fuente` is missing or invalid, a journey cites a missing, unconfirmed or discarded
rule (or, alone, any REQ), an anchor is not in the code, a text is too long or uses jargon,
`comprobacion` is missing, or a seal no longer matches. It warns, without failing, when an agreed rule
(with a screen, when using BCDD) has no journey nor reason, when data was proposed by the agent, and
(with BCDD) when the contract is still a draft. Exit code 2 means wrong usage.

### Seal

```sh
node skills/cvdd/scripts/cvdd.mjs sellar J-01 [project folder]
```

A person runs this after reviewing an expired journey against the new rule. The agent never does.
It stops with exit code 1, writing nothing, when `cvdd.yaml` has problems (the same ones `lint` reports);
`J-NN` has two digits or more.

### Playwright

Use `ejemplos/distribuidora-norte/cvdd/playwright.config.mjs` as the template (run it with
`npx playwright test -c cvdd/playwright.config.mjs`): it points `testDir` at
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

`ejemplos/distribuidora-norte/` holds the Annex A example (`fuente: { tipo: bcdd }`): a BCDD contract,
journey J-01 «Un pedido que supera el crédito espera al encargado» and a small static demo app.
`ejemplos/solo-reglas/` is the minimal standalone one (`fuente: { tipo: propia }`): `cvdd/reglas.md`, one
journey citing only an RN, and a static page with its anchors.

```sh
npm install
npm test              # unit and CLI tests
npm run lint:ejemplo  # 0 errors, 5 expected warnings (draft contract, agent-proposed data, RN without journey)
npm run lint:solo     # standalone example: 0 errors, 0 warnings
npm run test:e2e      # J-01 in Playwright against the demo app
```

## Layout

```
docs/cvdd.md                    specification
skills/cvdd/SKILL.md            agent skill
skills/cvdd/scripts/cvdd.mjs    CLI (lint, sellar, informe, agente)
skills/cvdd/scripts/mision.mjs  client missions: preparar, sesion (with a local result receiver) and registrar, which write evidence, feedback or a «no cumple» report into cvdd/ (never overwriting, never touching bcdd/)
skills/cvdd/scripts/lib/        rules source (contract or reglas.md), journey, YAML, seal and lint
skills/cvdd/scripts/playwright/ Playwright runner and seeding guard
ejemplos/distribuidora-norte/   example with BCDD: contract, journeys, demo app, seeding and Playwright config in cvdd/
ejemplos/solo-reglas/           example without BCDD: cvdd/reglas.md, one journey, static page
test/, skills/cvdd/tests/       tests
```

## License

MIT. The example contract `ejemplos/distribuidora-norte/bcdd/contrato.md` comes from BCDD, also MIT
(Copyright (c) 2026 BCDD contributors).
