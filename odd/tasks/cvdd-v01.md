# Feature: cvdd-v01

CVDD v0.1 per `docs/cvdd.md` §12: journey format, seal, lint and Playwright execution, with the
Distribuidora Norte example (Annex A) running end to end. Branch `feat/cvdd-v0.1`.
Zero runtime dependencies for the skill scripts (same style as BCDD); `@playwright/test` only as dev/peer dependency of the runner.

## Specs

- **S1 — Scope.** `docs/cvdd.md` §12, row v0.1: «Formato de journey, sello, lint, ejecución en Playwright». Value: «Tests de aceptación que citan el contrato y detectan reglas cambiadas».
- **S2 — Journey format.** `docs/cvdd.md` §5 (fields table §5.1, steps §5.2, comprobación §5.3) and Annex A.2 (J-01). Additions decided in this feature (must be written back into §5): optional `ruta` (start path, default `/`); `valor` on steps with `evento: cambio` (required for `test` mode); `sin_mision` map in `cvdd.yaml` (§4.1) for RN without a journey and its reason.
- **S3 — Seal.** `docs/cvdd.md` §6.1: «Normalizar: descomponer Unicode (NFD), quitar tildes y diacríticos, pasar a minúsculas, colapsar espacios y recortar extremos.» «Calcular SHA-256 del resultado en UTF-8 y guardar los primeros 12 caracteres hexadecimales.» Example: RN-02 of the BCDD example contract → `sha256:0d21927f8dce`; same text with double spaces, «SUPERE» and «limite» → same seal; «supere» replaced by «alcance» → different seal. §6.2: «Una persona confirma con `cvdd sellar J-NN`, que actualiza el sello sin vencer la misión. El agente nunca lo hace solo.»
- **S4 — Lint.** `docs/cvdd.md` §11.3 verbatim: «`cvdd lint` falla (código 1) cuando: un journey cita una RN o un REQ que no existe en el contrato; un journey cita una RN *A confirmar* o *Descartada*; un `ancla` no aparece como `data-cvdd-id` en el código; un texto supera el largo o usa jerga; falta `comprobacion`; el sello no coincide (journey vencido). Advierte, sin fallar, cuando una RN acordada con pantalla no tiene journey ni motivo, o cuando los datos son `propuesto-por-agente`.» Plus Annex A finding: warn when the contract `estado` is `borrador` («no ofrecer misiones al cliente todavía»).
- **S5 — Texts.** `docs/cvdd.md` §9: «Máximo dos frases y 25 palabras por paso.» Jargon list: «API, endpoint, payload, backend, frontend, DOM, query, schema, estado (en sentido técnico), null, token, request, response, JSON.» («estado» is not linted: its technical sense is not detectable.)
- **S6 — Playwright execution.** `docs/cvdd.md` §7 (mode `test`, «Playwright | CI, en cada cambio») and §5.3 (checks on screen, `contiene` / `no_contiene`). §7.2 seeding adapter interface: «`crear(journey) → { acceso, id }` y `descartar(id)`»; «si la URL del entorno es la de producción, falla antes de crear nada».
- **S7 — Example.** Annex A: J-01 «Un pedido que supera el crédito espera al encargado» runs green in Playwright against a small static demo app of Distribuidora Norte, and the lint over the example reports the borrador and `propuesto-por-agente` warnings.

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S2, S3, S4, S5 (+ example contract/journeys of S7) | gentle-ai-worker (context backstop) | done | 378e97e |
| T2 | S6, S7 | gentle-ai-worker, isolated worktree, in parallel with T1 | done | 743a7f4 |
| T3 | S1 (SKILL.md, README, install notes) | inline | done | see Log L11 |

## Log

- **L1** (user, original request): «necesito que investigues todos sobre este documento, que tan viable es poder incorporarlo a nuestro ecosistema de desarrollo y si realmente es necesario armar toda la metodologia»
- **L2** (user): «esto solo tomalo como una idea.. podrias proponer y mejorarlo aun mas»
- **L3** (user, approving the spec draft): «ok»
- **L4** (user, name): chose «CVDD · Client Validation Driven Development»; folder «qbit-CVDD asi deberia llamarse».
- **L5** (user, start of implementation): «ok, continua»
- **L7** (BCDD session, final 0.5 formats): section 3 header «| ID | Regla | Ejemplo | Estado | Fuente |», Ejemplo optional («—» if none), «situación → resultado»; ending in «(a confirmar)» = not approved, so `datos_origen` must not be `ejemplo-aprobado` (new lint error). Seal identical on both sides, final period kept; rule and example sealed separately, inline or block form. `sin_mision:` block in cvdd/cvdd.yaml. Delivery evidence in the REQ Fuente: «entregado: nombre · fecha · misión CVDD J-NN · cvdd/aceptaciones/<fecha>-J-NN.json». Cambios marks «(redacción)», «Diferencia detectada», «Contradicción atajada». ID equivalence table in BCDD redaccion.md (Proyectos grandes); out of v0.1. Forwarded to the T1 worker.
- **L8** (user): «si renombras al igual que aca asi queda todo prolijo» (aligning with `qbitdevz/qbit-BCDD`). Local names already match (`qbit-CVDD`, Engram project `qbit-cvdd`; npm package name stays lowercase `qbit-cvdd` because npm forbids uppercase). GitHub repo `qbitdevz/qbit-CVDD`: user chose «Esperar a cerrar la v0.1»; create and push only after v0.1 is closed and verified, and confirm visibility then.
- **L9** (incident): session restart at 08:52 killed the first T1 worker; its partial lib/ files were reviewed and kept by the relaunched worker.
- **L10** (user): «ok arranca a fondo». T2 ran in parallel in worktree `../qbit-CVDD-t2` (removed after merge). Verified on the real example: `npm test` 90/90, `npm run lint:ejemplo` 0 errors / 5 warnings (borrador, propuesto-por-agente, RN-03/04/05 without journey), `npm run test:e2e` J-01 green. `produccion:` key and guard semantics written back into docs/cvdd.md §4.1/§7.2.
- **L11** (slices): T1 and T2 commits exceed the ~400-line slice (≈2.0k and ≈0.9k lines, mostly tests and example data); delivery shape to choose when publishing. T3 commit closes v0.1.
- **L12** (verification + review of T2, Risk item 2): native review of 378e97e..3e9eed6 approved (lineage review-66310b73a4cbd19d) with 5 advisories; independent verify found blocker B1 («https:/prod» bypassed the guard) and B2 (malformed production declarations disabled fail-closed). Fixed test-first in 74c89d8 (RED 5/7 observed, then 87/87 green, e2e green, RN-02 RED proof observed end to end, runner refuses production without adapter). Native review of 74c89d8 approved (review-806dfe458ac6169f) with advisories: single-label production hosts (`http://app-prod:3000`) now rejected (usability), runner does not check the adapter's `acceso` / absolute `ruta`, runner wiring untested, Node floor 22 reason undocumented. Re-verify mxyhufqj-4-yee2 pending.
- **L13** (re-verification of 74c89d8): S6 met; remaining major gap: journey `ruta` `//host` sent the browser off-environment. Fixed test-first in 8896e23 (RED 8/100, GREEN 110/110; lint and runner reject `//127.0.0.2:4173/` as observed; `acceso` and final URL guarded; IPv4-mapped IPv6 read as IPv4; single-label hosts accepted only as full http(s) URLs). Native review approved (review-70f3a86391ca7947) with advisories left as follow-ups: §5.1 says the runner rejects a bad `ruta` while `urlInicio` alone reduces it (true at runner level via journey validation, misleading for direct callers); same-origin checks in `urlInicio`/`urlDeNavegacion` unreachable and untested; a non-absolute `acceso` yields the generic invalid-URL message. v0.1 closed: 6 commits, ~3.6k authored lines; delivery shape (one PR or chained) and creating `qbitdevz/qbit-CVDD` are the user's decisions (L8).
- **L6** (decision): repo initialised (`main` 45a1bc0 holds the original .docx and `docs/cvdd.md`); feature branch `feat/cvdd-v0.1`. Example contract copied from BCDD `skills/bcdd/assets/ejemplo-contrato.md` (MIT, «Copyright (c) 2026 BCDD contributors») into `ejemplos/distribuidora-norte/bcdd/contrato.md`.
