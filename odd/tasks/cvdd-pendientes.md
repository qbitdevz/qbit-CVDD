# Feature: cvdd-pendientes

Close the non-blocking advisories left by the native reviews and verifications of cvdd-v01 and cvdd-fuente,
before merging PRs #1 and #2. Branch `fix/cvdd-pendientes`, chained on `feat/cvdd-fuente`.

## Specs

Each item comes from a review or verification claim (quoted). Some may already be fixed by cvdd-fuente: confirm with a test first; if the test is already GREEN, keep it as a regression test and say so.

- **S1 — Anchor scan robustness.** «recorrer calls statSync on every entry with no error handling. […] a broken symlink, or a symlink loop that statSync follows until ELOOP, throws out of lintProyecto. The user sees an uncaught exception instead of the lint report. journey.mjs:199 has the same pattern for entries under cvdd/journeys.» Expected: unreadable entries are skipped (or reported as a lint warning), never a stack trace.
- **S2 — sellar with invalid config.** «`cvdd sellar` ignores config problems whenever cargarConfig returns a non-null config. If cvdd.yaml has no `contrato` key […] the user gets an uncaught stack trace instead of a message and exit code.» Expected: `sellar` prints the config problems and exits 1, same as `lint`. Also: «The rewrite builds a RegExp by interpolating the stored seal text without escaping it. […] a malformed regla value reaches this line and throws a raw SyntaxError instead of a readable message.»
- **S3 — Missing CLI lint tests.** «duplicate journey id, role not listed in cvdd.yaml, the `codigo` validation that rejects absolute paths and `..` segments, and invalid `limites` or `modos` values. A file named .yml is silently ignored and not counted.» One CLI test each (exit code + exact output); `.yml` journeys: either load them or warn — decide and document.
- **S4 — Single sources.** «norm duplicates normalizar from sello.mjs […] Two copies of a function that the seal depends on can drift apart.» «The journey id pattern is defined in two places with different quantifiers. Here it is /^J-\d+$/, while journey.mjs defines RE_ID_JOURNEY as /^J-\d{2,}$/.» Also «The combining-mark strip regex contains literal combining characters instead of a code-point range escape» → use `̀-ͯ`. Seal output must not change (RN-02 → `sha256:0d21927f8dce`).
- **S5 — Runner messages and dead checks.** «For a non-absolute `acceso` (`/?tenant=1`) […] The clearer «no es una URL absoluta» message from `urlInicio` is then never reached.» «The new origin check in `urlInicio` appears unreachable […] No test reaches either throw path.» Expected: a non-absolute `acceso` gets a clear message, and the same-origin checks are either reachable and tested or removed with the guarantee documented as coming from `rutaDelSitio`.
- **S6 — Docs.** «Section 5.1 says `cvdd lint` and the runner both reject an invalid `ruta`. The runner does not reject it» (make §5.1 and §7.2 agree with the code). «The ignore list also skips .git, test-results and playwright-report, but the docs describe the default search as everything except cvdd/, bcdd/ and node_modules/.» «The RN-01 sin_mision reason in the docs omits the phrase […] which the example cvdd.yaml includes.» Log order in odd/tasks/cvdd-v01.md (L6 after L7-L8) — leave as is, it is history.

Out of scope: IPv4-compatible IPv6 / NAT64 normalisation (deprecated forms, refused when nothing is declared).

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1-S6 | gentle-ai-worker (context backstop) | done | see L2 |

## Log

- **L1** (user): «mergea todo.. pero antes ve por los pendientes chicos»
- **L2** (evidence): RED 11 failing (S1 symlinks, S2 config problems + regex, S3 `.yml`, S4 combining marks and J-1, S5 non-absolute `acceso`); GREEN `npm test` 201/201; `lint:ejemplo` 0/5; `lint:solo` 0; `test:e2e` J-01 green; seal RN-02 still `sha256:0d21927f8dce` (matches BCDD `cobertura.mjs --hashes`). Already-green items kept as regression tests: duplicate id, unknown role, `codigo` absolute/`..`, `limites`/`modos`, sellar without `fuente`, broken `J-02.yaml` symlink. Same-origin checks removed (unreachable: 1.9M-input fuzz), guarantee documented as coming from `rutaDelSitio` and pinned by an exhaustive sweep test. Visible changes: `.yml` journeys load; `sellar J-1` is usage error (exit 2); `id: J-1` reported with the file path prefix; new message «el acceso devuelto por la siembra no es una URL absoluta: «/?tenant=1»».
