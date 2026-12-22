# Feature: cvdd-restantes

Close the last advisories of the native reviews and verifications not covered by cvdd-pendientes (PR #3).
Branch `fix/cvdd-restantes` from `main` (203a90d).

## Specs

- **S1 — Error helpers in lint.** Review R2-001: «The journey-scoped error helper E_ is named almost identically to the file-level helper E, and both are used in the same function. The underscore suffix does not say what distinguishes them.» Rename to self-describing names. No output change.
- **S2 — Error location without parsing text.** Review R2-002: «Problem messages from the journey validator are classified as step or comprobacion locations by a regex and then split back apart on the first colon-space. The location is encoded in display text and recovered by parsing, so a wording change in journey.mjs would silently change where the error is reported.» The validator returns the location as data (e.g. `{ donde, mensaje }`); lint uses it. Exact lint output stays byte-identical (all existing CLI tests unchanged and green).
- **S3 — sellar rewrite branches.** Review R2-007: «The reescribir loop contains two branches that do the same replacement by different methods, a regex test in one and a plain includes plus replace in the other. The split is not explained.» Unify into one replacement path (or explain why two are needed in a comment), with a test for the inline form (`RN-02: { regla: "…" }`) and the block form (`RN-02:` / `regla: "…"`), including a seal value that contains regex characters, and that unrelated lines (another RN with the same old seal value, comments) are not touched.
- **S4 — Deprecated IPv6 forms in the production guard.** Verification advisory: «Deprecated IPv4-compatible IPv6 (`[::127.0.0.1]`) and NAT64 are not normalised. With nothing declared they are refused as non-loopback, and with a declaration they could still compare unequal to the IPv4.» Read `[::a.b.c.d]` (and its hex form the WHATWG parser emits) and the NAT64 well-known prefix `64:ff9b::/96` as the embedded IPv4, in both environment and declarations, like `::ffff:`. Tests: each form vs a declared IPv4 is refused; with nothing declared, the forms embedding 127.x count as loopback; `[::1]` and `[::]` behaviour unchanged. Document in docs/cvdd.md §7.2.

- **S5 — Verifier advisories on bd05179.** (a) «`0.0.0.0/8` addresses are treated inconsistently»: declare `0.0.0.5`, environment `http://[::0.0.0.5]` (browser writes `[::5]`) is allowed while `[64:ff9b::5]` is read as `0.0.0.5` and refused. Decision (parent): a production declaration whose host is in `0.0.0.0/8` is invalid (not a reachable machine) and fails closed with the existing invalid-declaration error; `[::1]` / `[::]` unchanged. (b) «A comment on a block-form RN line gets rewritten»: `RN-02:   # regla: sha256:OLD` followed by `regla: "sha256:OLD"` rewrites both; expected only the value (pre-existing). `sellar` must never change text inside YAML comments. (c) «SIIT `[::ffff:0:a.b.c.d]` is not read as its IPv4» — read it as the embedded IPv4 like `::ffff:`. Plus the verifier's two regression tests verbatim (adjust only expectations changed by (c), and say which).

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1-S4 | gentle-ai-worker (context backstop) | done | bd05179 |
| T2 | S5 | gentle-ai-worker (context backstop) | done | see L4 |

## Log

- **L1** (user): «ve con todo sobre  los pendientes chicos» (after PR #3 merged; remaining advisories listed by the parent).
- **L2** (evidence): S1/S2 refactors with all 201 existing CLI tests green and unchanged expected strings; S2 validator returns `{ codigo, donde, mensaje }` (new test/journey.test.mjs, RED on missing export then GREEN). S3 RED exposed a real bug: with `regla` and `ejemplo` on the same inline line only the last change was applied; fixed with one `reemplazarValor`. S4 RED 2/4 then GREEN: `[::a.b.c.d]` and `64:ff9b::/96` read as the embedded IPv4 (env and declarations); `[::1]`/`[::]` unchanged. Totals: `npm test` 215/215, `lint:ejemplo` 0/5, `lint:solo` 0, `test:e2e` J-01 green. Parent spot check: `[::10.0.0.5]` vs `10.0.0.5` refused, `[64:ff9b::10.0.0.5]` refused, `[::127.0.0.1]` local allowed.
- **L3** (verification of bd05179): S1-S4 met (645 guard combinations vs base, 21 byte-identical lint outputs, sellar CLI cases). Native review review-3260928d522be93e approved with no findings. Three advisories → S5, following the user's «ve con todo».
- **L4** (evidence): S5 RED then GREEN for (a), (b), (c); `npm test` 228/228, `lint:ejemplo` 0/5, `lint:solo` 0, `test:e2e` J-01 green. Verifier tests added; the guard one adjusted only for SIIT (`[::ffff:0:a00:5]` now refused vs 10.0.0.5, `[::ffff:0:7f00:1]` now local). Parent differential vs bd05179 over 22 environments × 10 declarations: 149 equal, 71 changed; the only refused→allowed is `[::ffff:0:7f00:1]` with nothing declared (SIIT loopback, intended); all others are allowed→refused (0.0.0.0/8 declarations invalid, SIIT matching).
- **L5** (review review-2c50ed4ebdfa3cbf of 5d9c53d): approved; advisory R3-001 «inicioComentario does not handle the YAML single-quote escape `''`» fixed inline test-first (RED: `'it''s #x'` cut at 14, expected 17; GREEN); `inicioComentario` exported for the unit test.
