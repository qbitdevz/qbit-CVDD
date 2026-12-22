# Feature: cvdd-v02-v05

Finish aligning CVDD with BCDD 0.5 and develop stages v0.2 to v0.5 of `docs/cvdd.md` §12.
One branch and one PR per task, merged to `main` after its checks; T2 runs in worktree `../qbit-CVDD-v02`.

## Specs

- **S1 — Align with BCDD 0.5.** §13 «Pendiente» is stale: «**[BCDD 0.5]** Formato final de las columnas *Ejemplo*, de la evidencia por requisito y de la tabla de equivalencias de ID. BCDD avisa cuando esté.» and «Nombre del repositorio: la carpeta se llama `qbit-ivd`, la metodología CVDD.» BCDD 0.5.0 is released (tag v0.5.0). Every «**[BCDD 0.5]**» marker becomes a statement of what exists, checked against `../qbit-BCDD/skills/bcdd/references/{modos,redaccion}.md`. §6.3 verbatim: «Cuando BCDD divide un contrato por módulo, los ID cambian (por ejemplo, `RN-02` pasa a `VEN-RN-02`) y BCDD publica una tabla de equivalencias. CVDD resuelve los ID viejos con esa tabla, sigue validando el sello y el lint propone actualizar el journey al ID nuevo.» (out of v0.1, L7 of cvdd-v01) — implement it in lint.
- **S2 — v0.2.** §12: «Runner de tour y misión sobre Driver.js, `CVDD_MODO`, adaptador de siembra» — «Validación del cliente sobre el sistema real». §7 modes `mision` («El cliente, guiado | Staging | Que una persona compruebe la regla y deje evidencia») and `ayuda` («El usuario final | Producción | Aprender la pantalla; sin comprobación ni evidencia»). §7.1: «Una misión solo se ofrece al cliente si su journey pasó en modo `test` sobre el mismo build.» §7.2 ephemeral tenant on the real staging backend. §7.3: `CVDD_MODO` = `off` / `ayuda` / `validacion`, «El código de CVDD se carga con importación dinámica detrás de esa constante. Con `CVDD_MODO=off` la aplicación tiene que compilar igual que sin CVDD; la verificación de la etapa v0.2 lo comprueba comparando los bundles.» and «`validacion` … Nunca en producción: el build falla si se intenta». §11.1 skill mode **Misión**: «prepara el entorno, la lista de misiones y el mensaje». User decisions: Driver.js; «Plugin de Vite + receta genérica»; proof on the Distribuidora Norte demo app.
- **S3 — v0.3.** §12: «Evidencia, feedback y reporte "no cumple" con test en rojo» — «Cierra el ciclo con BCDD y ODD». §8.1 three results (Aprobada → `cvdd/aceptaciones/<fecha>-<journey>.json`; No cumple → «reporte con el journey, los datos y lo que se vio, listo para una tarea ODD con un test de Playwright en rojo»; No es lo que quiero → `cvdd/feedback/<fecha>-<journey>.md` «con la cita textual»), formats §8.2 and §8.3 verbatim, BCDD evidence line «misión CVDD J-01 · cvdd/aceptaciones/2026-04-02-J-01.json». §11.1 modes **Registrar** («escribe evidencia o feedback y propone el paso en BCDD, sin darlo») and **Informe** («cobertura, vencidos, resultados y fricción»).
- **S4 — v0.4.** §12: «Modo ayuda en producción, tours de novedades desde Cambios de BCDD, eventos PostHog» — «Onboarding y medición de fricción». §10 events `cvdd_journey_iniciado`, `cvdd_paso_completado`, `cvdd_journey_abandonado`, `cvdd_mision_resultado`; «Consentimiento previo»; «**Nunca** se envían valores tipeados, solo qué ancla se tocó»; friction rule «Un paso que tarda más del triple de su referencia, o con abandono mayor al 20%, se marca con fricción en el informe».
- **S5 — v0.5.** §12: «Agente ingenuo: un LLM con navegador intenta la misión solo con el texto simple» — «Detectar textos o pantallas confusas antes del cliente».

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1 | gentle-ai-worker, branch feat/cvdd-alinear | done | see L4 |
| T2 | S2 | gentle-ai-worker, worktree ../qbit-CVDD-v02, branch feat/cvdd-v0.2 (parallel with T1) | pending | — |
| T3 | S3 | worker after T2 | pending | — |
| T4 | S4 | worker after T3 | pending | — |
| T5 | S5 | worker after T4; LLM provider/credentials decision first | pending | — |

## Log

- **L1** (user): «bcdd ya esta terminado, ahora falta terminar  de alinear y desarrollar cvdd»
- **L2** (user decisions): Alcance «Todo hasta v0.5»; Tour «Driver.js (Recomendado)»; Build «Plugin de Vite + receta genérica (Recomendado)»; Prueba real «App de demo de Distribuidora Norte (Recomendado)».
- **L3** (context): CVDD 0.1.0 released (tag v0.1.0, main 7ed3298); BCDD 0.5.0 released.
- **L4** (T1 evidence): RED 12/15 in test/equivalencias.test.mjs, GREEN 14/14 (one vacuous test removed); `npm test` 243/243; `lint:ejemplo` 0/5; `lint:solo` 0; `test:e2e` J-01 green. No «[BCDD 0.5]» marker left; `qbit-ivd` gone; Driver.js recorded as decided. Differences followed from BCDD: §6.2 only «(redacción)» exists (removed the never-implemented «posible cambio de redacción» lint claim); equivalence table read tolerantly by column name (BCDD fixes no title/columns); BCDD `cobertura.mjs` ignores split contracts, so only `cvdd lint` covers them; delivery evidence lives in the REQ Fuente column as «entregado: nombre · fecha · medio». New warning «! J-01: cita RN-02, que en la tabla de equivalencias de bcdd/contrato.md pasó a VEN-RN-02: actualizá el journey al ID nuevo.» Leftover: comment «el contrato v2 todavía no tiene columna Ejemplo» in the example J-01 (T2 surface).
