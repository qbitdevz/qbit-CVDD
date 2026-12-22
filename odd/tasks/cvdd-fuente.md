# Feature: cvdd-fuente

CVDD usable alone or with BCDD: one "rules source" with two modes in `cvdd/cvdd.yaml` (`bcdd` and `propia`).
Branch `feat/cvdd-fuente`, chained on `feat/cvdd-v0.1` (PR #1). Proposal from the BCDD session, decisions by the user.

## Specs

- **S1 — Source modes.** «fuente: { tipo: bcdd, contrato: bcdd/contrato.md }. Es el modo actual.» «fuente: { tipo: propia, reglas: cvdd/reglas.md }. Es el modo aislado.» «Si están los dos o no hay ninguno, cvdd lint da error. Nada se detecta "por magia".» The old top-level `contrato:` key of `cvdd.yaml` is removed (v0.1 unreleased); `sin_mision:` stays as is.
- **S2 — reglas.md format.** «cvdd/reglas.md (modo aislado) usa el MISMO formato que la sección 3 de BCDD 0.5, con la tabla | ID | Regla | Ejemplo | Estado | Fuente |, IDs RN-NN y estados Acordada / A confirmar / Descartada.» User: «Sí, tabla idéntica a BCDD» (Fuente column kept; «—» allowed). Own frontmatter with a version (proposed `cvdd-reglas: 1`, `version: N`) so journeys keep citing `contrato: { version, rn, req? }`. A «## Cambios» section: «El agente propone y una persona confirma, y cada cambio deja una línea en una sección Cambios del mismo archivo.»
- **S3 — REQ.** User: «Opcional solo en modo propio». In `bcdd` mode `req` stays required; in `propia` mode it is optional and citing a REQ is an error (no requirements exist).
- **S4 — Journey compatibility.** The journey `contrato:` block is not renamed in any mode (BCDD `cobertura.mjs:47` reads it).
- **S5 — Seal.** «Sello: el mismo algoritmo en los dos modos. Si el texto no cambia, migrar de modo no vence ninguna misión.»
- **S6 — Coverage in propia mode.** `cvdd lint` warns for every RN «Acordada» without journey nor reason in `sin_mision` (no REQ to tell whether it has a screen). All other S4/S5 lint rules of cvdd-v01 apply unchanged in both modes.
- **S7 — Docs and example.** `docs/cvdd.md` (§4.1, §5, §11.3, new section for the rules source and migration to BCDD: «BCDD Adoptar va a leer cvdd/reglas.md como fuente y conservar los ID»), README, SKILL.md; the Distribuidora Norte example migrated to `fuente: { tipo: bcdd, … }`, plus a minimal standalone example.

- **S8 — One folder.** CVDD writes only inside `cvdd/`, plus the `data-cvdd-id` anchors in the interface code. The seeding adapter moves to `cvdd/siembra.mjs` and the Playwright config to `cvdd/playwright.config.mjs` (recommended locations, documented in the spec; `siembra:` in cvdd.yaml stays configurable). SKILL.md gets a hard rule like BCDD's: write only in `cvdd/` and the anchors; never touch `bcdd/`, `odd/`, `AGENTS.md`, `CLAUDE.md` or other tools' config. Playwright output (`test-results/`, `playwright-report/`) is ignored, not versioned.

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1-S8 | gentle-ai-worker (context backstop) | done | see Log L6 |

## Log

- **L1** (BCDD session relay, correlation dbe8f58b5b186a6b4b3c20c01985e498): «Requisito nuevo del humano: CVDD tiene que poder usarse SOLA, de forma aislada, y también JUNTO CON BCDD.» Full proposal points 1-7 (fuente with two modes; reglas.md same table as BCDD §3; same seal; quién escribe qué; evidencia; migración vía BCDD Adoptar; BCDD unchanged for standalone use). Asked: «si reglas.md lleva la columna Fuente y si aceptan REQ opcionales».
- **L2** (user): Columna Fuente — «Sí, tabla idéntica a BCDD (Recomendado)»; REQ — «Opcional solo en modo propio (Recomendado)»; alcance — «Rama nueva encadenada al PR #1 (Recomendado)».
- **L4** (BCDD session, correlation 2be6e8d5b24a76ca18ed50505fc8c965): BCDD applied its side in 6759d02 (feat/bcdd-0.5, unpublished): cobertura.mjs reads `fuente:` (inline or block); with `tipo: propia` prints «cvdd/ usa su propia fuente de reglas: este contrato no rige sus journeys. La cobertura la da cvdd lint.» and exits 0; modos.md Adoptar uses cvdd/reglas.md as base of section 3 keeping IDs and text. Frozen names: key `fuente`, value `propia`, path `cvdd/reglas.md` — «Si cambian el nombre de la clave "fuente", del valor "propia" o la ruta de reglas.md, avísennos antes de publicar.»
- **L5** (user, asked whether CVDD and BCDD keep everything in a project folder like ODD): «no creo que esta bien asi, o lo que vos creas mas conveniente y recomendado». Parent decided S8 (one folder, BCDD-style hard rule); added to T1.
- **L6** (evidence): T1 RED 58/62 failing in test/fuente.test.mjs, GREEN `npm test` 179/179; `lint:ejemplo` 0 errors / 5 warnings; `lint:solo` 0 errors; `test:e2e` J-01 green; BCDD 6759d02 `cobertura.mjs` reads the bcdd example (RN-02 → J-01) and reports `{"fuente":"propia"}` for ejemplos/solo-reglas. Format details beyond S2 to relay to BCDD: rules table under `## Reglas del negocio` (leading number tolerated); estados outside Acordada / A confirmar / Descartada are a lint error (so «Vigente» is rejected in reglas.md); frontmatter only `cvdd-reglas: 1` + `version: N` (no estado, no borrador warning in propia mode); Fuente column not required by the parser.
- **L7** (BCDD session, correlation 244ad4b38d5ac80c3724ae76def84bea): no conflicts with BCDD 0.5 (qbitdevz/qbit-BCDD#1). Adoptar maps estados: Acordada with client-approved mission → Acordada citing evidence; Acordada without → Vigente or A confirmar as a person declares; A confirmar stays; Descartada stays and goes to Fuera de alcance. «BCDD nunca genera ni edita cvdd/reglas.md». «pueden mergear #1 y #2 cuando quieran; el orden entre los dos repos es indistinto.» docs/cvdd.md «Migrar a BCDD» corrected (it said estados were kept as is).
- **L3** (decision): answer sent to the BCDD session with S1-S6; the journey `contrato:` block keeps its name because BCDD `cobertura.mjs:47` reads it.
