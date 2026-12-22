// v0.4 · El módulo virtual `virtual:cvdd` y la receta genérica con telemetría y novedades (docs/cvdd.md §7.3, §10): cada pieza se importa
// solo si el modo y cvdd.yaml la piden; lo que no se entiende de los Cambios del contrato avisa y el build sigue.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { cvdd } from '../../scripts/vite/index.mjs';
import { carpetaTemporal, copiarEjemplo, limpiar, proyectoMinimo, RAIZ_REPO, reemplazar } from './helpers.mjs';

afterEach(limpiar);
const BUILD = { CVDD_BUILD: 'build-1', CVDD_MODO: undefined, CVDD_URL_PRODUCCION: undefined, CVDD_ENTORNO: undefined };
const TELEMETRIA = 'telemetria: { proveedor: posthog, consentimiento: requerido }\n';

function modulo(modo, { telemetria = false, mutar } = {}) {
  const dir = proyectoMinimo();
  if (telemetria) reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', `${TELEMETRIA}roles:`);
  mutar?.(dir);
  const avisos = [];
  const p = cvdd({ raiz: dir, modo, env: BUILD });
  p.config({}, { command: 'build', mode: 'staging' });
  p.configResolved({ logger: { warn: (m) => avisos.push(m) } });
  return { v: p.load('\0virtual:cvdd'), avisos, p };
}

test('ayuda sin telemetria en cvdd.yaml: ni importa ni crea la telemetría; trae las novedades del contrato', () => {
  const { v } = modulo('ayuda');
  assert.doesNotMatch(v, /telemetria|crearTelemetria|arranque-mision|iniciarMision/);
  assert.match(v, /^export const novedades = \{"ultimas":\{"[0-9a-f]{6}":2\},"entradas":\[\{"journey":"J-01"/m);
  assert.match(v, /^arrancar\(\{ modo, build, journeys, iniciarTour, novedades \}\);$/m);
});

test('ayuda con posthog: importa la telemetría del runtime y se la pasa al arranque; sigue sin misión', () => {
  const { v } = modulo('ayuda', { telemetria: true });
  assert.match(v, /^import \{ crearTelemetria \} from 'virtual:cvdd\/telemetria';$/m);
  assert.match(v, /^const telemetria = crearTelemetria\(\{ proveedor: "posthog" \}\);$/m);
  assert.match(v, /^arrancar\(\{ modo, build, journeys, iniciarTour, novedades, telemetria \}\);$/m);
  assert.doesNotMatch(v, /mision|Mision/);
});

test('validacion con posthog: la misión recibe la telemetría y el arranque lleva entorno y misión; sin telemetria recibe null', () => {
  const { v } = modulo('validacion', { telemetria: true });
  assert.match(v, /^import \{ crearMision \} from 'virtual:cvdd\/arranque-mision';$/m);
  assert.match(v, /^const mision = crearMision\(\{ build, entorno, journeys, iniciarMision, telemetria \}\);$/m);
  assert.match(v, /^arrancar\(\{ modo, build, entorno, journeys, iniciarTour, novedades, telemetria, mision \}\);$/m);
  const sin = modulo('validacion').v;
  assert.match(sin, /crearMision\(\{ build, entorno, journeys, iniciarMision, telemetria: null \}\)/);
  assert.doesNotMatch(sin, /crearTelemetria/);
});

test('con off el módulo sigue vacío aunque cvdd.yaml pida telemetría', () => {
  assert.equal(modulo('off', { telemetria: true }).v, 'export {};\n');
});

test('sin Cambios que citen un journey de ayuda no hay constante de novedades', () => {
  const { v } = modulo('ayuda', { mutar: (dir) => reemplazar(dir, 'bcdd/contrato.md', '### v2 — 2026-03-18 — reunión de seguimiento del 17/03', '### v2 — 2026-03-18 — ortografía (redacción)') });
  assert.doesNotMatch(v, /novedades/);
});

test('un Cambios que no se entiende avisa por el registro de Vite y el build sigue', () => {
  const { v, avisos } = modulo('ayuda', { mutar: (dir) => reemplazar(dir, 'bcdd/contrato.md', '### v1 — 2026-03-04 — reunión inicial', '### Primera versión\n- **Nuevo:** RN-02.\n\n### v1 — 2026-03-04 — reunión inicial') });
  assert.match(v, /export const novedades/);
  assert.deepEqual(avisos, ['CVDD: bcdd/contrato.md: Cambios: no entendí la entrada «### Primera versión» (tiene que ser «### vN — fecha — motivo»): no se usa para las novedades.']);
});

test('una telemetria mal escrita corta el build antes de generar nada, como cualquier error de cvdd.yaml', () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', 'telemetria: { proveedor: posthog }\nroles:');
  const p = cvdd({ raiz: dir, modo: 'ayuda', env: BUILD });
  assert.throws(() => p.config({}, { command: 'build', mode: 'production' }), /CVDD: los journeys no son válidos.*cvdd\/cvdd\.yaml: con «telemetria\.proveedor: posthog» falta «telemetria\.consentimiento: requerido»/s);
});

test('receta genérica: el JSON lleva novedades y telemetria; lo que no se entiende de Cambios sale por stderr sin cortar nada', () => {
  const raiz = copiarEjemplo();
  reemplazar(raiz, 'cvdd/cvdd.yaml', 'siembra:', `${TELEMETRIA}siembra:`);
  reemplazar(raiz, 'bcdd/contrato.md', '### v1 — 2026-03-04 — reunión inicial', '### Primera versión\n\n### v1 — 2026-03-04 — reunión inicial');
  const r = spawnSync(process.execPath, [join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'bundle', 'generar.mjs'), '--modo', 'ayuda', raiz], { encoding: 'utf8', env: { ...process.env, ...BUILD } });
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(r.stdout);
  assert.deepEqual(b.telemetria, { proveedor: 'posthog' });
  assert.equal(b.novedades.entradas[0].journey, 'J-01');
  assert.match(r.stderr, /^CVDD: bcdd\/contrato\.md: Cambios: no entendí la entrada «### Primera versión»/);
  const sin = spawnSync(process.execPath, [join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'bundle', 'generar.mjs'), '--modo', 'ayuda', copiarEjemplo()], { encoding: 'utf8', env: { ...process.env, ...BUILD } });
  assert.equal('telemetria' in JSON.parse(sin.stdout), false);
  assert.equal(sin.stderr, '');
});
