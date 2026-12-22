# Feature: cvdd-restantes

Close the last advisories of the native reviews and verifications not covered by cvdd-pendientes (PR #3).
Branch `fix/cvdd-restantes` from `main` (203a90d).

## Specs

- **S1 — Error helpers in lint.** Review R2-001: «The journey-scoped error helper E_ is named almost identically to the file-level helper E, and both are used in the same function. The underscore suffix does not say what distinguishes them.» Rename to self-describing names. No output change.
- **S2 — Error location without parsing text.** Review R2-002: «Problem messages from the journey validator are classified as step or comprobacion locations by a regex and then split back apart on the first colon-space. The location is encoded in display text and recovered by parsing, so a wording change in journey.mjs would silently change where the error is reported.» The validator returns the location as data (e.g. `{ donde, mensaje }`); lint uses it. Exact lint output stays byte-identical (all existing CLI tests unchanged and green).
- **S3 — sellar rewrite branches.** Review R2-007: «The reescribir loop contains two branches that do the same replacement by different methods, a regex test in one and a plain includes plus replace in the other. The split is not explained.» Unify into one replacement path (or explain why two are needed in a comment), with a test for the inline form (`RN-02: { regla: "…" }`) and the block form (`RN-02:` / `regla: "…"`), including a seal value that contains regex characters, and that unrelated lines (another RN with the same old seal value, comments) are not touched.
- **S4 — Deprecated IPv6 forms in the production guard.** Verification advisory: «Deprecated IPv4-compatible IPv6 (`[::127.0.0.1]`) and NAT64 are not normalised. With nothing declared they are refused as non-loopback, and with a declaration they could still compare unequal to the IPv4.» Read `[::a.b.c.d]` (and its hex form the WHATWG parser emits) and the NAT64 well-known prefix `64:ff9b::/96` as the embedded IPv4, in both environment and declarations, like `::ffff:`. Tests: each form vs a declared IPv4 is refused; with nothing declared, the forms embedding 127.x count as loopback; `[::1]` and `[::]` behaviour unchanged. Document in docs/cvdd.md §7.2.

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1-S4 | gentle-ai-worker (context backstop) | done | see L2 |

## Log

- **L1** (user): «ve con todo sobre  los pendientes chicos» (after PR #3 merged; remaining advisories listed by the parent).
- **L2** (evidence): S1/S2 refactors with all 201 existing CLI tests green and unchanged expected strings; S2 validator returns `{ codigo, donde, mensaje }` (new test/journey.test.mjs, RED on missing export then GREEN). S3 RED exposed a real bug: with `regla` and `ejemplo` on the same inline line only the last change was applied; fixed with one `reemplazarValor`. S4 RED 2/4 then GREEN: `[::a.b.c.d]` and `64:ff9b::/96` read as the embedded IPv4 (env and declarations); `[::1]`/`[::]` unchanged. Totals: `npm test` 215/215, `lint:ejemplo` 0/5, `lint:solo` 0, `test:e2e` J-01 green. Parent spot check: `[::10.0.0.5]` vs `10.0.0.5` refused, `[64:ff9b::10.0.0.5]` refused, `[::127.0.0.1]` local allowed.
