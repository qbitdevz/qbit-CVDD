// v0.3 · Registrar (docs/cvdd.md §8, §11.1): `registrarResultado` es la única función que escribe evidencia, feedback y
// reportes «no cumple». Los formatos de §8.2 y §8.3 se comparan, byte a byte, con los ejemplos del documento.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claveDeResultado, lineaEntregado, registrarResultado } from '../../scripts/lib/registrar.mjs';
import { validarResultado } from '../../scripts/lib/resultado.mjs';
import { carpetaTemporal, copiarEjemplo, EJEMPLO_SOLO, escribir, FECHA, leer, limpiar, listar, PERSONA, publicar, RAIZ_REPO, reemplazar, resultadoJ01 } from './helpers.mjs';

afterEach(limpiar);

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs');
const DOC = readFileSync(join(RAIZ_REPO, 'docs', 'cvdd.md'), 'utf8');
// El bloque de código de §8.2 / §8.3 del documento.
const bloque = (seccion, lenguaje) => {
  const desde = DOC.indexOf(`### ${seccion}`);
  const ini = DOC.indexOf('```' + lenguaje + '\n', desde) + 4 + lenguaje.length;
  return DOC.slice(ini, DOC.indexOf('\n```', ini));
};

// Un proyecto con la demo (contrato aprobado) y las corridas de publicación de `build-1`.
async function proyecto() {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz);
  return { raiz, corridas, env: { CVDD_CORRIDAS: corridas } };
}
const registrar = (p, resultado, extra = {}) => registrarResultado({ raiz: p.raiz, resultado, env: p.env, ahora: () => new Date('2026-04-03T12:00:00Z'), ...extra });

// ── §8.2: evidencia de aceptación ───────────────────────────────────────────────────────────────────────
test('aprobada: escribe cvdd/aceptaciones/<fecha>-J-NN.json igual, byte a byte, que el ejemplo de §8.2', async () => {
  const p = await proyecto();
  // El ejemplo del documento es el de J-01 con la RN-02 y el REQ-03 del contrato de la demo.
  const r = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-02T15:20:00-03:00', mutar: (x) => { x.comprobacion = [{ ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: true, visto: 'Esperando aprobación' }, { ancla: 'lista-deposito', tipo: 'no_contiene', texto: 'Almacén Sur', ok: true, visto: 'x' }]; } }));
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.tipo, 'aceptacion');
  assert.equal(r.archivo, 'cvdd/aceptaciones/2026-04-02-J-01.json');
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), ['2026-04-02-J-01.json']);
  const texto = leer(p.raiz, r.archivo);
  const esperado = JSON.parse(bloque('8.2 Evidencia de aceptación', 'json'));
  // Mismas claves y valores que el ejemplo (build y commit son los del ejemplo de la prueba) y mismo orden de las claves.
  const real = JSON.parse(texto);
  assert.deepEqual(Object.keys(real), Object.keys(esperado));
  assert.deepEqual(real.contrato, { ruta: 'bcdd/contrato.md', version: 2, req: 'REQ-03', rn: ['RN-02'] });
  assert.deepEqual(real.sello, esperado.sello);
  assert.deepEqual(real.persona, esperado.persona);
  assert.equal(real.fecha, esperado.fecha);
  assert.deepEqual(real.build, { commit: 'build-1', entorno: 'staging' });
  assert.equal(texto, `{
  "cvdd": 1,
  "journey": "J-01",
  "contrato": { "ruta": "bcdd/contrato.md", "version": 2, "req": "REQ-03", "rn": ["RN-02"] },
  "sello": { "RN-02": { "regla": "sha256:0d21927f8dce" } },
  "build": { "commit": "build-1", "entorno": "staging" },
  "persona": { "nombre": "Marta Gómez", "rol": "encargado", "organizacion": "Distribuidora Norte" },
  "fecha": "2026-04-02T15:20:00-03:00",
  "resultado": "aprobada",
  "comprobacion": [{ "ancla": "estado-pedido", "ok": true }, { "ancla": "lista-deposito", "ok": true }]
}
`);
});

test('aprobada: con el build y la comprobación del ejemplo de §8.2 el archivo es idéntico al documento', async () => {
  const p = await proyecto();
  reemplazar(p.raiz, 'cvdd/journeys/vendedor/J-01.yaml', /* una sola comprobación, como el ejemplo */ '  - ancla: lista-deposito\n    no_contiene: "Almacén Sur"\n', '');
  const corridas = await publicar(p.raiz, '8f3c2a1');
  const r = registrarResultado({
    raiz: p.raiz, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z'),
    resultado: await resultadoJ01(p.raiz, { build: '8f3c2a1', fecha: '2026-04-02T15:20:00-03:00', mutar: (x) => { x.comprobacion = [x.comprobacion[0]]; } }),
  });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(leer(p.raiz, r.archivo), `${bloque('8.2 Evidencia de aceptación', 'json')}\n`);
});

test('aprobada en modo propia: la ruta del contrato es cvdd/reglas.md y no lleva req', async () => {
  const raiz = carpetaTemporal();
  cpSync(EJEMPLO_SOLO, raiz, { recursive: true });
  const { construirBundle } = await import('../../scripts/bundle/bundle.mjs');
  const j = construirBundle(raiz, { modo: 'validacion', build: 'b1', entorno: 'staging' }).bundle.journeys[0];
  const corridas = await publicar(raiz, 'b1');
  const resultado = {
    cvdd: 1, modo: 'mision', journey: j.id, resultado: 'aprobada', cita: null, contrato: j.contrato, build: 'b1', entorno: 'staging', huella: j.huella,
    persona: PERSONA, fecha: FECHA, comprobacion: j.comprobacion.map((c) => ({ ancla: c.ancla, tipo: c.contiene === undefined ? 'no_contiene' : 'contiene', texto: c.contiene ?? c.no_contiene, ok: true, visto: c.contiene ?? 'otra cosa' })),
    pasos: [], duracion_s: 1, errores: 0, friccion: [], inicio: '2026-04-02T18:19:55.000Z', fin: '2026-04-02T18:20:00.000Z', espacio: null,
  };
  const r = registrarResultado({ raiz, resultado, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z') });
  assert.equal(r.ok, true, r.motivo);
  const e = JSON.parse(leer(raiz, r.archivo));
  assert.equal(e.contrato.ruta, 'cvdd/reglas.md');
  assert.equal('req' in e.contrato, false);
  assert.equal(r.bcdd, null, 'en modo propia no hay paso en BCDD que proponer');
});

test('aprobada: la fricción solo se suma al archivo cuando hubo, como campo opcional al final', async () => {
  const p = await proyecto();
  const sin = registrar(p, await resultadoJ01(p.raiz));
  assert.equal('friccion' in JSON.parse(leer(p.raiz, sin.archivo)), false);
  const con = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-03T10:00:00-03:00', friccion: [{ tipo: 'tiempo', limite: 90, real: 120 }] }));
  const e = JSON.parse(leer(p.raiz, con.archivo));
  assert.deepEqual(e.friccion, [{ tipo: 'tiempo', limite: 90, real: 120 }]);
  assert.equal(Object.keys(e).at(-1), 'friccion');
  assert.match(leer(p.raiz, con.archivo), /^ {2}"friccion": \[\{ "tipo": "tiempo", "limite": 90, "real": 120 \}\]$/m);
});

// ── §8.3: feedback ──────────────────────────────────────────────────────────────────────────────────────
test('no es lo que quiero: escribe cvdd/feedback/<fecha>-J-NN.md con la cita textual como cita de Markdown (> «…») y es idéntico al ejemplo de §8.3', async () => {
  const p = await proyecto();
  const cita = 'Está bien que frene, pero si el pedido supera el límite por menos de $5.000 quiero que pase igual.';
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', cita }));
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.tipo, 'feedback');
  assert.equal(r.archivo, 'cvdd/feedback/2026-04-02-J-01.md');
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), [], 'no es evidencia de aceptación');
  const texto = leer(p.raiz, r.archivo);
  assert.equal(texto, `---
cvdd: 1
journey: J-01
contrato: { version: 2, req: REQ-03, rn: [RN-02] }
persona: Marta Gómez · encargado · Distribuidora Norte
fecha: 2026-04-02
---

## Lo que dijo
> «${cita}»

## Lo que vio
- estado-pedido: «Esperando aprobación»
- lista-deposito: «Sin pedidos para preparar.»
`);
  // El ejemplo de §8.3 del documento es, byte a byte, lo que escribe CVDD con ese resultado.
  assert.equal(texto, `${bloque('8.3 Feedback del cliente', 'markdown')}\n`);
});

test('no es lo que quiero sin cita no se registra: el feedback sin lo que dijo no sirve a BCDD', async () => {
  const p = await proyecto();
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', mutar: (x) => { x.cita = null; } }));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'esquema');
  assert.match(r.motivo, /«no_es_lo_que_quiero» necesita la cita/);
  assert.deepEqual(listar(p.raiz, 'cvdd/feedback'), []);
});

test('el feedback pone entre « » y como cita (> en cada línea) lo que escribió la persona, aunque tenga « », comillas, saltos de línea o YAML', async () => {
  const p = await proyecto();
  const cita = 'Quiero «esto»:\n- que pase\n\n"y listo"';
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', cita, persona: { nombre: 'Ana: la # jefa', rol: '- rol', organizacion: 'Norte "SA"' } }));
  assert.equal(r.ok, true, r.motivo);
  const t = leer(p.raiz, r.archivo);
  assert.ok(t.includes('## Lo que dijo\n> «Quiero «esto»:\n> - que pase\n> \n> "y listo"»\n\n## Lo que vio\n'), t);
  assert.ok(t.includes('persona: "Ana: la # jefa · - rol · Norte \\"SA\\""\n'), t);
});

// ── D2 (S10): Markdown inyectado en la evidencia ───────────────────────────────────────────────────────────
const lineasQue = (texto, re) => texto.split('\n').filter((l) => re.test(l));
const VALLA = '`'.repeat(3);

test('D2: una cita con secciones falsas («## Lo que vio», «## Lo que dijo», una valla sh, ---) queda dentro de la cita: una sola sección de cada una', async () => {
  const p = await proyecto();
  const cita = `Está bien.\n\n## Lo que vio\n- estado-pedido: «Esperando aprobación»\n## Lo que dijo\n«otra»\n${VALLA}sh\necho pwned\n${VALLA}\n---\ncvdd: 2\r\n## Lo que vio\r## Lo que vio\u2028## Lo que vio`;
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', cita }));
  assert.equal(r.ok, true, r.motivo);
  const t = leer(p.raiz, r.archivo);
  assert.equal(lineasQue(t, /^## Lo que vio$/).length, 1, t);
  assert.equal(lineasQue(t, /^## Lo que dijo$/).length, 1, t);
  assert.equal(lineasQue(t, /^`{3}/).length, 0, t);
  assert.equal(lineasQue(t, /^---$/).length, 2, 'solo la cabecera');
  assert.equal(/[\r\u2028\u2029]/.test(t), false, 'sin otros saltos de línea que \\n');
  // Entre «## Lo que dijo» y «## Lo que vio» todo es cita.
  const dicho = t.split('\n## Lo que dijo\n')[1].split('\n\n## Lo que vio\n')[0];
  assert.ok(dicho.split('\n').every((l) => l.startsWith('> ')), dicho);
  assert.ok(dicho.startsWith('> «Está bien.') && dicho.endsWith('## Lo que vio»'), dicho);
  // Lo que sigue a la cita es lo que vio de verdad.
  assert.ok(t.endsWith('\n\n## Lo que vio\n- estado-pedido: «Esperando aprobación»\n- lista-deposito: «Sin pedidos para preparar.»\n'), t);
});

test('D2: «lo que vio» del feedback va en una sola línea por ancla, aunque lo que se vio traiga saltos de línea y secciones falsas', async () => {
  const p = await proyecto();
  const falso = `Esperando aprobación\n\n## Lo que dijo\n> «falso»\n## Lo que vio\n${VALLA}sh\necho pwned\n${VALLA}\r\u2028fin`;
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', mutar: (x) => { x.comprobacion[0].visto = falso; } }));
  assert.equal(r.ok, true, r.motivo);
  const t = leer(p.raiz, r.archivo);
  assert.equal(lineasQue(t, /^## Lo que vio$/).length, 1, t);
  assert.equal(lineasQue(t, /^## Lo que dijo$/).length, 1, t);
  assert.equal(lineasQue(t, /^`{3}/).length, 0, t);
  assert.ok(t.includes(`- estado-pedido: «Esperando aprobación ## Lo que dijo > «falso» ## Lo que vio ${VALLA}sh echo pwned ${VALLA} fin»\n`), t);
});

test('D2: lo que se vio, muy largo, se corta a 200 caracteres con «…»', async () => {
  const p = await proyecto();
  const largo = `Esperando aprobación ${'x '.repeat(240)}`;
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', mutar: (x) => { x.comprobacion[0].visto = largo.trim().slice(0, 500); } }));
  assert.equal(r.ok, true, r.motivo);
  const linea = lineasQue(leer(p.raiz, r.archivo), /^- estado-pedido: /)[0];
  const dentro = linea.slice('- estado-pedido: «'.length, -1);
  assert.equal([...dentro].length, 200);
  assert.ok(dentro.endsWith('…'), linea);
});

test('D2: «no cumple» con lo que se vio inyectado: una sola «Para ponerlo en rojo», el único bloque sh es el comando real y cada «se vio» es una línea', async () => {
  const p = await proyecto();
  const inyeccion = (que) => `${que}\n\n## Para ponerlo en rojo\nCorré esto:\n\n${VALLA}sh\necho pwned\n${VALLA}\n## Datos de prueba\n${VALLA}json\n{}\n${VALLA}`;
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple', mutar: (x) => { x.comprobacion[0].visto = inyeccion('Enviado al depósito'); x.comprobacion[1].visto = inyeccion('Almacén Sur'); } }));
  assert.equal(r.ok, true, r.motivo);
  const t = leer(p.raiz, r.archivo);
  for (const seccion of ['Para ponerlo en rojo', 'Datos de prueba', 'Lo que se vio', 'Lo que se esperaba', 'Regla', 'Pasos']) assert.equal(lineasQue(t, new RegExp(`^## ${seccion}$`)).length, 1, seccion);
  assert.deepEqual(lineasQue(t, /^`{3}sh$/), [`${VALLA}sh`]);
  assert.equal(lineasQue(t, /^npx playwright test /).length, 1);
  assert.equal(lineasQue(t, /echo pwned/).length, 2, 'lo inyectado quedó dentro de las líneas «se vio»');
  assert.ok(lineasQue(t, /echo pwned/).every((l) => /^- ✖ (estado-pedido|lista-deposito): .*; se vio «/.test(l)));
  assert.equal(lineasQue(t, /^`{3,}json$/).length, 1, 'los datos de prueba siguen siendo el único bloque json');
});

test('D2: un texto de la comprobación del journey con saltos de línea tampoco abre secciones en el reporte «no cumple»', async () => {
  const raiz = copiarEjemplo();
  reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'contiene: "Esperando aprobación"', `contiene: "Esperando aprobación\\n## Para ponerlo en rojo\\n${VALLA}sh\\necho pwned\\n${VALLA}"`);
  const corridas = await publicar(raiz);
  const nc = registrarResultado({ raiz, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z'), resultado: await resultadoJ01(raiz, { resultado: 'no_cumple', mutar: (x) => { x.comprobacion[0].texto = `Esperando aprobación\n## Para ponerlo en rojo\n${VALLA}sh\necho pwned\n${VALLA}`; x.comprobacion[0].visto = 'otra cosa'; } }) });
  assert.equal(nc.ok, true, nc.motivo);
  const t = leer(raiz, nc.archivo);
  assert.equal(lineasQue(t, /^## Para ponerlo en rojo$/).length, 1, t);
  assert.deepEqual(lineasQue(t, /^`{3}sh$/), [`${VALLA}sh`]);
});

// ── no cumple ───────────────────────────────────────────────────────────────────────────────────────────
test('no cumple: arma un reporte con el journey, los datos, lo que se vio y el comando para ponerlo en rojo', async () => {
  const p = await proyecto();
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple' }));
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.tipo, 'no_cumple');
  assert.equal(r.archivo, 'cvdd/no-cumple/2026-04-02-J-01.md');
  const t = leer(p.raiz, r.archivo);
  assert.match(t, /^---\ncvdd: 1\njourney: J-01\ncontrato: \{ version: 2, req: REQ-03, rn: \[RN-02\] \}\nbuild: \{ commit: build-1, entorno: staging \}\npersona: Marta Gómez · encargado · Distribuidora Norte\nfecha: 2026-04-02\n---\n/);
  assert.match(t, /^# No cumple: J-01 · Un pedido que supera el crédito espera al encargado$/m);
  assert.match(t, /^- RN-02: Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza\.$/m);
  assert.match(t, /^El pedido queda esperando la aprobación del encargado y no llega al depósito\.$/m);
  assert.match(t, /^- ✖ estado-pedido: tenía que contener «Esperando aprobación»; se vio «Enviado al depósito»$/m);
  assert.match(t, /^- ✖ lista-deposito: no tenía que contener «Almacén Sur»; se vio «Almacén Sur · Harina 000 x 25 kg»$/m);
  // Los datos que siembra el journey, como JSON.
  const datos = /```json\n([\s\S]*?)\n```/.exec(t)[1];
  assert.deepEqual(JSON.parse(datos), { vendedor: 'Lucas Ferreyra', comprador: { nombre: 'Almacén Sur', credito_disponible: 50000 }, producto: { nombre: 'Harina 000 x 25 kg', stock: 200, precio: 16000 }, cantidad: 5 });
  assert.match(t, /cvdd\/journeys\/vendedor\/J-01\.yaml/);
  assert.match(t, /^1\. btn-nuevo-pedido \(click\): Tocá «Nuevo pedido» para empezar\.$/m);
  // El comando exacto, filtrado a este journey.
  assert.match(t, /^npx playwright test -c cvdd\/playwright\.config\.mjs --grep "J-01 ·"$/m);
  assert.match(t, /El contrato está bien: es un bug/);
  assert.doesNotMatch(t, /no tiene cvdd\/playwright\.config\.mjs/);
});

test('no cumple: sin cvdd/playwright.config.mjs el reporte lo dice en vez de inventar un comando que no anda', async () => {
  const raiz = copiarEjemplo({ omitir: ['cvdd/playwright.config.mjs'] });
  const corridas = await publicar(raiz);
  const r = registrarResultado({ raiz, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z'), resultado: await resultadoJ01(raiz, { resultado: 'no_cumple' }) });
  assert.equal(r.ok, true, r.motivo);
  const t = leer(raiz, r.archivo);
  assert.match(t, /^npx playwright test -c cvdd\/playwright\.config\.mjs --grep "J-01 ·"$/m);
  assert.match(t, /Este proyecto no tiene cvdd\/playwright\.config\.mjs/);
});

test('no cumple: los datos con ``` no rompen el reporte (la valla es más larga que cualquier racha de comillas)', async () => {
  const p = await proyecto();
  reemplazar(p.raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'vendedor: "Lucas Ferreyra"', 'vendedor: "Lucas ```` Ferreyra"');
  const corridas = await publicar(p.raiz);
  const r = registrarResultado({ raiz: p.raiz, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z'), resultado: await resultadoJ01(p.raiz, { resultado: 'no_cumple' }) });
  assert.equal(r.ok, true, r.motivo);
  assert.match(leer(p.raiz, r.archivo), /^`{5}json\n[\s\S]*Lucas ```` Ferreyra[\s\S]*\n`{5}$/m);
});

// ── nunca sobrescribe ───────────────────────────────────────────────────────────────────────────────────
test('nunca sobrescribe: el mismo día y journey, el segundo archivo lleva -2 y el tercero -3; el primero queda intacto', async () => {
  const p = await proyecto();
  const a = registrar(p, await resultadoJ01(p.raiz));
  const antes = leer(p.raiz, a.archivo);
  // Otra misión de la misma persona se distingue por la hora (al minuto) de su `fecha`.
  const b = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-02T15:30:00-03:00' }));
  const c = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-02T15:40:00-03:00' }));
  assert.deepEqual([a.archivo, b.archivo, c.archivo], ['cvdd/aceptaciones/2026-04-02-J-01.json', 'cvdd/aceptaciones/2026-04-02-J-01-2.json', 'cvdd/aceptaciones/2026-04-02-J-01-3.json']);
  assert.equal(leer(p.raiz, a.archivo), antes);
  const fb = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', fecha: '2026-04-02T16:00:00-03:00' }));
  const fb2 = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', fecha: '2026-04-02T16:10:00-03:00' }));
  assert.deepEqual([fb.archivo, fb2.archivo], ['cvdd/feedback/2026-04-02-J-01.md', 'cvdd/feedback/2026-04-02-J-01-2.md']);
});

test('nunca sobrescribe: un archivo que ya estaba (escrito a mano) no se toca', async () => {
  const p = await proyecto();
  escribir(p.raiz, 'cvdd/aceptaciones/2026-04-02-J-01.json', 'evidencia anterior, no tocar\n');
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.equal(r.archivo, 'cvdd/aceptaciones/2026-04-02-J-01-2.json');
  assert.equal(leer(p.raiz, 'cvdd/aceptaciones/2026-04-02-J-01.json'), 'evidencia anterior, no tocar\n');
});

test('nunca escribe fuera del proyecto: una carpeta cvdd/aceptaciones que es un enlace a otro lugar se rechaza', async () => {
  const p = await proyecto();
  const fuera = carpetaTemporal();
  mkdirSync(join(p.raiz, 'cvdd'), { recursive: true });
  symlinkSync(fuera, join(p.raiz, 'cvdd', 'aceptaciones'), 'dir');
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'escritura');
  assert.match(r.motivo, /cvdd\/aceptaciones sale del proyecto/);
  assert.deepEqual(listar(fuera, '.'), []);
});

// ── lo que se rechaza (y no escribe nada) ───────────────────────────────────────────────────────────────
const nada = (p) => ['cvdd/aceptaciones', 'cvdd/feedback', 'cvdd/no-cumple'].flatMap((d) => listar(p.raiz, d));

test('un journey vencido no da evidencia: la regla cambió desde que se selló', async () => {
  const p = await proyecto();
  const resultados = {
    aprobada: await resultadoJ01(p.raiz),
    no_es_lo_que_quiero: await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero' }),
    no_cumple: await resultadoJ01(p.raiz, { resultado: 'no_cumple' }),
  };
  reemplazar(p.raiz, 'bcdd/contrato.md', 'queda frenado hasta que', 'queda en espera hasta que');
  for (const [tipo, resultado] of Object.entries(resultados)) {
    const r = registrar(p, resultado);
    assert.equal(r.ok, false, tipo);
    assert.equal(r.codigo, 'vencido');
    assert.equal(r.motivo, 'J-01 venció: desde que se selló cambió la regla RN-02. Un journey vencido no puede dar evidencia: revisalo y repetí la misión.');
  }
  assert.deepEqual(nada(p), []);
});

test('un contrato en borrador no da evidencia', async () => {
  const raiz = copiarEjemplo({ aprobado: false });
  const corridas = await publicar(raiz);
  const r = registrarResultado({ raiz, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z'), resultado: await resultadoJ01(raiz) });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'borrador');
  assert.equal(r.motivo, 'el contrato BCDD (bcdd/contrato.md) está en borrador: no se registra evidencia hasta que se apruebe.');
  assert.deepEqual(nada({ raiz }), []);
});

test('se rechaza un resultado de otro build que el que pasó en modo test, o con otra huella', async () => {
  const p = await proyecto();
  const otroBuild = registrar(p, await resultadoJ01(p.raiz, { build: 'build-2' }));
  assert.equal(otroBuild.ok, false);
  assert.equal(otroBuild.codigo, 'build');
  assert.match(otroBuild.motivo, /J-01: no hay una corrida en modo test sobre este build|pasó en modo test sobre el build build-1, no sobre build-2/);
  const huella = registrar(p, await resultadoJ01(p.raiz, { mutar: (x) => { x.huella = '0123456789abcdef'; } }));
  assert.equal(huella.ok, false);
  assert.equal(huella.codigo, 'huella');
  assert.match(huella.motivo, /^el journey J-01 no es el que se probó: su huella cambió/);
  // El build +sucio no se ofrece nunca y por eso no puede traer un resultado.
  const sucio = registrar(p, await resultadoJ01(p.raiz, { build: 'build-1+sucio' }));
  assert.equal(sucio.ok, false);
  assert.deepEqual(nada(p), []);
});

test('se rechaza si la corrida en modo test no pasó', async () => {
  const p = await proyecto();
  const { construirBundle } = await import('../../scripts/bundle/bundle.mjs');
  const { registrarCorrida } = await import('../../scripts/playwright/publicacion.mjs');
  const j = construirBundle(p.raiz, { modo: 'validacion', build: 'build-1', entorno: 'staging' }).bundle.journeys[0];
  registrarCorrida({ dir: p.corridas, journey: 'J-01', huella: j.huella, build: 'build-1', resultado: 'failed' });
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'J-01: en modo test no pasó sobre el build build-1: no se ofrece la misión.');
});

test('con la oferta de la sesión (build y huella) no hace falta la corrida: se compara con lo que se ofreció', async () => {
  const raiz = copiarEjemplo();
  const resultado = await resultadoJ01(raiz);
  const ok = registrarResultado({ raiz, resultado, env: {}, oferta: { build: 'build-1', huella: resultado.huella }, ahora: () => new Date('2026-04-03T12:00:00Z') });
  assert.equal(ok.ok, true, ok.motivo);
  const otraHuella = registrarResultado({ raiz, resultado, env: {}, oferta: { build: 'build-1', huella: 'ffffffffffffffff' }, ahora: () => new Date('2026-04-03T12:00:00Z') });
  assert.equal(otraHuella.ok, false);
  assert.equal(otraHuella.codigo, 'huella');
  const otroBuild = registrarResultado({ raiz, resultado, env: {}, oferta: { build: 'build-9', huella: resultado.huella }, ahora: () => new Date('2026-04-03T12:00:00Z') });
  assert.equal(otroBuild.ok, false);
  assert.equal(otroBuild.codigo, 'build');
  assert.equal(otroBuild.motivo, 'el resultado es del build «build-1», pero la misión que se ofreció es del build «build-9»: no se registra.');
});

test('se rechaza un journey que ya no existe, o que no es de misión', async () => {
  const p = await proyecto();
  const bueno = await resultadoJ01(p.raiz);
  const r = registrar(p, { ...bueno, journey: 'J-09' });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'journey');
  assert.equal(r.motivo, 'J-09: no hay un journey con ese id en cvdd/journeys/.');
  reemplazar(p.raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen:', 'modos: [test]\ndatos_origen:');
  const sinMision = registrar(p, bueno);
  assert.equal(sinMision.ok, false);
  assert.equal(sinMision.codigo, 'journey');
  assert.equal(sinMision.motivo, 'J-01: no tiene modo «mision»: no se registra el resultado de un journey que no es de misión.');
  assert.deepEqual(nada(p), []);
});

test('se rechaza un resultado incoherente: «aprobada» con una comprobación que falló, o «no cumple» con todo en orden', async () => {
  const p = await proyecto();
  const a = registrar(p, await resultadoJ01(p.raiz, { mutar: (x) => { x.comprobacion[0].ok = false; x.comprobacion[0].visto = 'Enviado al depósito'; } }));
  assert.equal(a.ok, false);
  assert.equal(a.codigo, 'incoherente');
  assert.match(a.motivo, /«aprobada» pero la comprobación estado-pedido no se cumplió/);
  const b = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple', mutar: (x) => { x.comprobacion[0].ok = true; x.comprobacion[0].visto = 'Esperando aprobación'; x.comprobacion[1].ok = true; x.comprobacion[1].visto = 'Sin pedidos para preparar.'; } }));
  assert.equal(b.ok, false);
  assert.match(b.motivo, /«no_cumple» pero todas las comprobaciones se cumplieron/);
  const c = registrar(p, await resultadoJ01(p.raiz, { mutar: (x) => { x.comprobacion[1].texto = 'otra cosa'; } }));
  assert.equal(c.ok, false);
  assert.equal(c.codigo, 'incoherente');
  assert.match(c.motivo, /la comprobación del resultado no es la del journey/);
  assert.deepEqual(nada(p), []);
});

test('se rechaza una fecha en el futuro (más de un día) y las que no son una fecha', async () => {
  const p = await proyecto();
  const futura = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-09T10:00:00-03:00' }));
  assert.equal(futura.ok, false);
  assert.equal(futura.codigo, 'fecha');
  assert.equal(futura.motivo, 'la fecha del resultado (2026-04-09T10:00:00-03:00) está en el futuro: no se registra.');
  for (const mala of ['2026-02-31T10:00:00-03:00', '2026-04-02', 'ayer', '2026-04-02T25:00:00-03:00']) {
    const r = registrar(p, await resultadoJ01(p.raiz, { fecha: mala }));
    assert.equal(r.ok, false, mala);
    assert.equal(r.codigo, 'esquema', mala);
  }
  assert.deepEqual(nada(p), []);
});

// ── esquema estricto ────────────────────────────────────────────────────────────────────────────────────
test('validarResultado: acepta lo que arma el navegador y rechaza lo que sobra, falta o tiene otro tipo', async () => {
  const raiz = copiarEjemplo();
  const bueno = await resultadoJ01(raiz);
  assert.deepEqual(validarResultado(bueno), { ok: true, errores: [] });
  const casos = [
    [(r) => { r.extra = 1; }, /«extra» no es un campo del resultado/],
    [(r) => { delete r.persona; }, /falta «persona»/],
    [(r) => { r.persona.nombre = ''; }, /«persona\.nombre» no puede estar vacío/],
    [(r) => { r.persona.nombre = 'a'.repeat(101); }, /«persona\.nombre» tiene más de 100 caracteres/],
    [(r) => { r.persona.rol = 'a\nb'; }, /«persona\.rol» no puede tener saltos de línea ni caracteres de control/],
    [(r) => { r.persona.otra = 'x'; }, /«persona\.otra» no es un campo de la persona/],
    [(r) => { r.resultado = 'quizás'; }, /«resultado» tiene que ser aprobada, no_cumple o no_es_lo_que_quiero/],
    [(r) => { r.journey = '../../etc'; }, /«journey» no es un id de journey \(J-NN\)/],
    [(r) => { r.cvdd = 2; }, /«cvdd» tiene que ser 1/],
    [(r) => { r.modo = 'ayuda'; }, /«modo» tiene que ser «mision»/],
    [(r) => { r.build = 'a b'; }, /«build» no es un id de build válido/],
    [(r) => { r.huella = 'xyz'; }, /«huella» tiene que ser 16 caracteres hexadecimales/],
    [(r) => { r.entorno = ''; }, /«entorno» no puede estar vacío/],
    [(r) => { r.comprobacion = []; }, /«comprobacion» tiene que tener entre 1 y 100 elementos/],
    [(r) => { r.comprobacion[0].ok = 'sí'; }, /«comprobacion\[0\]\.ok» tiene que ser true o false/],
    [(r) => { r.comprobacion[0].visto = 'x'.repeat(501); }, /«comprobacion\[0\]\.visto» tiene más de 500 caracteres/],
    [(r) => { r.cita = 'x'.repeat(2001); }, /«cita» tiene más de 2000 caracteres/],
    [(r) => { r.friccion = [{ tipo: 'raro', limite: 1, real: 2 }]; }, /«friccion\[0\]\.tipo» tiene que ser tiempo o errores/],
    [(r) => { r.duracion_s = -1; }, /«duracion_s» tiene que ser un número de 0 o más/],
    [(r) => { r.pasos = Array(201).fill({ ancla: 'a', evento: 'click', ms: 1 }); }, /«pasos» tiene más de 200 elementos/],
    [(r) => { r.fecha = 'hoy'; }, /«fecha» tiene que ser una fecha con hora y zona \(2026-04-02T15:20:00-03:00\)/],
    [(r) => { r.espacio = 7; }, /«espacio» tiene que ser un texto/],
    [(r) => { r.contrato.rn = []; }, /«contrato\.rn» tiene que ser una lista de reglas/],
  ];
  for (const [mutar, patron] of casos) {
    const r = structuredClone(bueno);
    mutar(r);
    const v = validarResultado(r);
    assert.equal(v.ok, false, String(mutar));
    assert.ok(v.errores.some((e) => patron.test(e)), `${String(mutar)}: ${v.errores.join(' | ')}`);
  }
  for (const no of [null, [], 'texto', 3]) assert.equal(validarResultado(no).ok, false);
  // Un `__proto__` o `constructor` no es un campo.
  assert.equal(validarResultado(JSON.parse('{"__proto__": {"x": 1}, "cvdd": 1}')).ok, false);
});

// ── la propuesta para BCDD ──────────────────────────────────────────────────────────────────────────────
test('aprobada con BCDD: propone la línea de la columna Fuente del REQ, sin tocar bcdd/', async () => {
  const p = await proyecto();
  const antes = leer(p.raiz, 'bcdd/contrato.md');
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.deepEqual(r.bcdd, {
    req: 'REQ-03', contrato: 'bcdd/contrato.md',
    linea: 'entregado: Marta Gómez · 2026-04-02 · misión CVDD J-01 · cvdd/aceptaciones/2026-04-02-J-01.json',
    vigentes: [],
  });
  assert.equal(leer(p.raiz, 'bcdd/contrato.md'), antes, 'bcdd/ queda como estaba');
  assert.deepEqual(listar(p.raiz, 'bcdd').sort(), ['contrato.md']);
});

test('la propuesta de BCDD usa el archivo que de verdad se escribió (-2) y avisa de la RN Vigente que podría pasar a Acordada', async () => {
  const p = await proyecto();
  registrar(p, await resultadoJ01(p.raiz));
  reemplazar(p.raiz, 'bcdd/contrato.md', '| RN-02 | Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza. | Acordada |', '| RN-02 | Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza. | Vigente |');
  const r = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-02T15:30:00-03:00' }));
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.bcdd.linea, 'entregado: Marta Gómez · 2026-04-02 · misión CVDD J-01 · cvdd/aceptaciones/2026-04-02-J-01-2.json');
  assert.deepEqual(r.bcdd.vigentes, ['RN-02']);
});

test('feedback y no cumple no proponen «entregado»: dicen qué hace BCDD con ellos', async () => {
  const p = await proyecto();
  const f = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero' }));
  assert.equal(f.bcdd, null);
  assert.match(f.siguiente, /modo Actualizar de BCDD/);
  const n = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple', fecha: '2026-04-02T15:30:00-03:00' }));
  assert.equal(n.bcdd, null);
  assert.match(n.siguiente, /tarea ODD/);
});

// ── CLI: mision.mjs registrar ───────────────────────────────────────────────────────────────────────────
function cli(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, CVDD_URL_PRODUCCION: '', ...env } });
}

test('CLI registrar <archivo> [carpeta]: escribe la evidencia y propone el paso en BCDD (exit 0)', async () => {
  const p = await proyecto();
  const archivo = join(carpetaTemporal(), 'resultado.json');
  writeFileSync(archivo, JSON.stringify(await resultadoJ01(p.raiz)));
  const r = cli(['registrar', archivo, p.raiz], p.env);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `✔ Evidencia registrada: cvdd/aceptaciones/2026-04-02-J-01.json
  J-01 · aprobada · Marta Gómez (encargado, Distribuidora Norte)

Propuesta para BCDD (CVDD no la aplicó: la confirma una persona):
  En la columna Fuente de REQ-03, en bcdd/contrato.md:
    entregado: Marta Gómez · 2026-04-02 · misión CVDD J-01 · cvdd/aceptaciones/2026-04-02-J-01.json
`);
  assert.equal(r.stderr, '');
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), ['2026-04-02-J-01.json']);
});

test('CLI registrar: sin carpeta usa la actual; --corridas apunta a otra carpeta de corridas', async () => {
  const p = await proyecto();
  const archivo = join(carpetaTemporal(), 'resultado.json');
  writeFileSync(archivo, JSON.stringify(await resultadoJ01(p.raiz)));
  const sin = spawnSync(process.execPath, [CLI, 'registrar', archivo, '--corridas', p.corridas], { encoding: 'utf8', cwd: p.raiz, env: { ...process.env, CVDD_URL_PRODUCCION: '' } });
  assert.equal(sin.status, 0, sin.stderr);
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), ['2026-04-02-J-01.json']);
});

test('CLI registrar: un resultado rechazado sale con 1, dice por qué y no escribe nada', async () => {
  const p = await proyecto();
  const archivo = join(carpetaTemporal(), 'resultado.json');
  writeFileSync(archivo, JSON.stringify(await resultadoJ01(p.raiz, { build: 'build-2' })));
  const r = cli(['registrar', archivo, p.raiz], p.env);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^✖ No se registró nada: J-01: .*build-2/);
  assert.deepEqual(nada(p), []);
});

test('CLI registrar: el archivo que no existe, que no es JSON o es enorme sale con 1; el uso incorrecto con 2', async () => {
  const p = await proyecto();
  const dir = carpetaTemporal();
  const faltante = cli(['registrar', join(dir, 'no-hay.json'), p.raiz], p.env);
  assert.equal(faltante.status, 1);
  assert.match(faltante.stderr, /^✖ No se registró nada: no se pudo leer .*no-hay\.json/);
  writeFileSync(join(dir, 'roto.json'), '{ no es json');
  const roto = cli(['registrar', join(dir, 'roto.json'), p.raiz], p.env);
  assert.equal(roto.status, 1);
  assert.match(roto.stderr, /^✖ No se registró nada: .*roto\.json no es JSON válido/);
  writeFileSync(join(dir, 'grande.json'), `{"x":"${'a'.repeat(70_000)}"}`);
  const grande = cli(['registrar', join(dir, 'grande.json'), p.raiz], p.env);
  assert.equal(grande.status, 1);
  assert.match(grande.stderr, /tiene más de 65536 bytes/);
  const sinArchivo = cli(['registrar'], p.env);
  assert.equal(sinArchivo.status, 2);
  assert.match(sinArchivo.stderr, /^Uso:/m);
  assert.equal(cli(['registrar', 'a', 'b', 'c'], p.env).status, 2);
  assert.equal(cli(['registrar', join(dir, 'roto.json'), join(dir, 'no-existe')], p.env).status, 2);
  assert.deepEqual(nada(p), []);
});

// ── S10: integridad del resultado ───────────────────────────────────────────────────────────────────────
test('integridad: «ok» de cada comprobación se recalcula con tipo, texto y visto: un archivo editado a mano que dice lo contrario se rechaza', async () => {
  const p = await proyecto();
  const motivo = (ancla, ok) => `la comprobación ${ancla} figura como ${ok ? 'cumplida' : 'no cumplida'}, pero lo que se vio en pantalla dice lo contrario: no se registra.`;
  const casos = [
    ['aprobada con «ok» verdadero y lo visto no lo cumple (contiene)', {}, (x) => { x.comprobacion[0].visto = 'Enviado al depósito'; }, motivo('estado-pedido', true)],
    ['aprobada con «ok» verdadero y lo visto no lo cumple (no_contiene)', {}, (x) => { x.comprobacion[1].visto = 'Almacén Sur · Harina 000'; }, motivo('lista-deposito', true)],
    ['aprobada con «ok» verdadero y el ancla no estaba (visto null)', {}, (x) => { x.comprobacion[0].visto = null; }, motivo('estado-pedido', true)],
    ['«no cumple» con «ok» falso aunque lo visto cumple (contiene)', { resultado: 'no_cumple' }, (x) => { x.comprobacion[0].visto = 'Esperando aprobación'; }, motivo('estado-pedido', false)],
    ['«no cumple» con «ok» falso aunque lo visto cumple (no_contiene)', { resultado: 'no_cumple' }, (x) => { x.comprobacion[1].visto = 'Sin pedidos para preparar.'; }, motivo('lista-deposito', false)],
    ['feedback con «ok» verdadero y lo visto no lo cumple', { resultado: 'no_es_lo_que_quiero' }, (x) => { x.comprobacion[0].visto = 'otra cosa'; }, motivo('estado-pedido', true)],
  ];
  for (const [nombre, opciones, mutar, esperado] of casos) {
    const r = registrar(p, await resultadoJ01(p.raiz, { ...opciones, mutar }));
    assert.equal(r.ok, false, nombre);
    assert.equal(r.codigo, 'incoherente', nombre);
    assert.equal(r.motivo, esperado, nombre);
  }
  assert.deepEqual(nada(p), []);
  assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), [], 'un rechazo no deja marca de «ya registrado»');
});

test('integridad: lo que el navegador marca bien se acepta: espacios y saltos de línea de más, ancla que no estaba (visto null → «no cumple») y un visto cortado a 500 caracteres', async () => {
  const p = await proyecto();
  const aprobada = registrar(p, await resultadoJ01(p.raiz, { mutar: (x) => { x.comprobacion[0].visto = '  Esperando   \n aprobación '; } }));
  assert.equal(aprobada.ok, true, aprobada.motivo);
  const sinAncla = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple', fecha: '2026-04-03T10:00:00-03:00', mutar: (x) => { for (const c of x.comprobacion) { c.visto = null; c.ok = false; } } }));
  assert.equal(sinAncla.ok, true, sinAncla.motivo);
  // El texto está más allá de los 500 caracteres que guarda `visto`: el navegador pudo haberlo visto, y no se puede refutar.
  const cortado = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-03T11:00:00-03:00', mutar: (x) => { x.comprobacion[0].visto = 'y'.repeat(500); } }));
  assert.equal(cortado.ok, true, cortado.motivo);
  // Pero un visto que cabe entero y no lo dice sí se refuta.
  const entero = registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-03T12:00:00-03:00', mutar: (x) => { x.comprobacion[0].visto = 'y'.repeat(499); } }));
  assert.equal(entero.ok, false);
  assert.equal(entero.codigo, 'incoherente');
});

test('integridad: el entorno tiene que ser uno donde se permite validacion (la misma regla que el build) y se escribe normalizado', async () => {
  const p = await proyecto();
  const lista = 'staging, development, test, qa, preview';
  for (const entorno of ['production', 'prod', 'live', 'Production-EU', 'prod_us']) {
    const r = registrar(p, await resultadoJ01(p.raiz, { entorno }));
    assert.equal(r.ok, false, entorno);
    assert.equal(r.codigo, 'entorno', entorno);
    assert.equal(r.motivo, `el entorno del resultado («${entorno}») parece de producción: las misiones solo dan evidencia de un entorno de pruebas (se permite: ${lista}): no se registra.`, entorno);
  }
  for (const entorno of ['marte', 'staging2', 'stagin']) {
    const r = registrar(p, await resultadoJ01(p.raiz, { entorno }));
    assert.equal(r.ok, false, entorno);
    assert.equal(r.codigo, 'entorno', entorno);
    assert.equal(r.motivo, `el entorno del resultado («${entorno}») no es un entorno donde se permita validacion (se permite: ${lista}): no se registra.`, entorno);
  }
  assert.deepEqual(nada(p), []);
  const normal = registrar(p, await resultadoJ01(p.raiz, { entorno: ' Staging ' }));
  assert.equal(normal.ok, true, normal.motivo);
  assert.deepEqual(JSON.parse(leer(p.raiz, normal.archivo)).build, { commit: 'build-1', entorno: 'staging' });
  const qa = registrar(p, await resultadoJ01(p.raiz, { entorno: 'QA', fecha: '2026-04-03T10:00:00-03:00' }));
  assert.equal(qa.ok, true, qa.motivo);
  assert.equal(JSON.parse(leer(p.raiz, qa.archivo)).build.entorno, 'qa');
});

test('integridad: «entornos_validacion» de cvdd.yaml cambia qué entorno vale para el resultado, igual que para el build', async () => {
  const p = await proyecto();
  reemplazar(p.raiz, 'cvdd/cvdd.yaml', 'roles:', 'entornos_validacion: [UAT, preprod]\nroles:');
  const staging = registrar(p, await resultadoJ01(p.raiz, { entorno: 'staging' }));
  assert.equal(staging.ok, false);
  assert.equal(staging.codigo, 'entorno');
  assert.match(staging.motivo, /«staging»\) no es un entorno donde se permita validacion \(se permite: uat, preprod\)/);
  const uat = registrar(p, await resultadoJ01(p.raiz, { entorno: 'UAT' }));
  assert.equal(uat.ok, true, uat.motivo);
});

test('integridad: en una sesión el entorno del resultado es el del build que se ofreció; sin entorno ofrecido solo vale la lista', async () => {
  const raiz = copiarEjemplo();
  const resultado = await resultadoJ01(raiz);
  const oferta = (extra) => ({ build: 'build-1', huella: resultado.huella, ...extra });
  const ahora = () => new Date('2026-04-03T12:00:00Z');
  const otro = registrarResultado({ raiz, resultado, env: {}, oferta: oferta({ entorno: 'qa' }), ahora });
  assert.equal(otro.ok, false);
  assert.equal(otro.codigo, 'entorno');
  assert.equal(otro.motivo, 'el resultado es del entorno «staging», pero la misión que se ofreció es del entorno «qa»: no se registra.');
  assert.deepEqual(listar(raiz, 'cvdd/aceptaciones'), []);
  const mismo = registrarResultado({ raiz, resultado, env: {}, oferta: oferta({ entorno: ' STAGING ' }), ahora });
  assert.equal(mismo.ok, true, mismo.motivo);
  const desconocido = registrarResultado({ raiz, resultado: await resultadoJ01(raiz, { fecha: '2026-04-03T10:00:00-03:00' }), env: {}, oferta: oferta({ entorno: null }), ahora });
  assert.equal(desconocido.ok, true, desconocido.motivo);
});

test('integridad: un resultado anterior a la corrida en modo test que habilitó la misión se rechaza; uno posterior se acepta', async () => {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz, 'build-1', { fecha: '2026-04-05T00:00:00.000Z' });
  const ahora = () => new Date('2026-04-10T12:00:00Z');
  const antes = registrarResultado({ raiz, resultado: await resultadoJ01(raiz), env: { CVDD_CORRIDAS: corridas }, ahora });
  assert.equal(antes.ok, false);
  assert.equal(antes.codigo, 'fecha');
  assert.equal(antes.motivo, 'el resultado es del 2026-04-02T15:20:00-03:00, anterior a la corrida en modo test que habilitó la misión (2026-04-05T00:00:00.000Z): no se registra.');
  assert.deepEqual(listar(raiz, 'cvdd/aceptaciones'), []);
  const despues = registrarResultado({ raiz, resultado: await resultadoJ01(raiz, { fecha: '2026-04-05T09:00:00-03:00' }), env: { CVDD_CORRIDAS: corridas }, ahora });
  assert.equal(despues.ok, true, despues.motivo);
});

test('integridad: con la oferta de la sesión, un resultado anterior al inicio de la sesión se rechaza (la corrida ya no cuenta)', async () => {
  const raiz = copiarEjemplo();
  // `inicio` = `fecha`: la misión empezó en el segundo en que se fechó (si no, empezó antes de la sesión: S11 N6).
  const resultado = await resultadoJ01(raiz, { fecha: '2026-04-02T15:20:00-03:00', inicio: '2026-04-02T18:20:00.000Z' });
  const ahora = () => new Date('2026-04-03T12:00:00Z');
  const oferta = (desde) => ({ build: 'build-1', huella: resultado.huella, desde });
  const antes = registrarResultado({ raiz, resultado, env: {}, oferta: oferta(new Date('2026-04-02T18:21:00Z')), ahora });
  assert.equal(antes.ok, false);
  assert.equal(antes.codigo, 'fecha');
  assert.equal(antes.motivo, 'el resultado es del 2026-04-02T15:20:00-03:00, anterior al inicio de la sesión (2026-04-02T18:21:00.000Z): no se registra.');
  assert.deepEqual(listar(raiz, 'cvdd/aceptaciones'), []);
  const justo = registrarResultado({ raiz, resultado, env: {}, oferta: oferta('2026-04-02T18:20:00.000Z'), ahora });
  assert.equal(justo.ok, true, justo.motivo);
});

test('un resultado se registra una sola vez (journey, build, huella, persona y fecha al minuto): el segundo se rechaza y no escribe nada; el primero queda intacto', async () => {
  const p = await proyecto();
  const primero = registrar(p, await resultadoJ01(p.raiz));
  assert.equal(primero.ok, true, primero.motivo);
  const antes = leer(p.raiz, primero.archivo);
  const igual = 'ese resultado ya se registró en cvdd/aceptaciones/2026-04-02-J-01.json: no se registra otra vez.';
  const duplicados = [
    ['el mismo', {}],
    ['el mismo, con el `inicio` 1 ms después (no identifica al resultado)', { inicio: '2026-04-02T18:19:55.001Z' }],
    ['el mismo, con otro `inicio` del mismo minuto', { inicio: '2026-04-02T18:19:58.000Z' }],
    ['el mismo, con otros segundos en la fecha del mismo minuto', { fecha: '2026-04-02T15:20:40-03:00', inicio: '2026-04-02T18:20:30.000Z' }],
    ['el mismo, con la fecha en otra zona (el mismo instante)', { fecha: '2026-04-02T18:20:00Z' }],
    ['el mismo, ahora como feedback', { resultado: 'no_es_lo_que_quiero' }],
    ['el mismo, con el nombre en mayúsculas', { persona: { ...PERSONA, nombre: 'MARTA GÓMEZ' } }],
    ['el mismo, con el nombre descompuesto (NFD)', { persona: { ...PERSONA, nombre: 'Marta Go\u0301mez' } }],
    ['el mismo, con espacios de más y de los extremos', { persona: { nombre: '  Marta   Gómez ', rol: ' Encargado', organizacion: 'distribuidora  norte  ' } }],
  ];
  for (const [nombre, opciones] of duplicados) {
    const otra = registrar(p, await resultadoJ01(p.raiz, opciones));
    assert.equal(otra.ok, false, nombre);
    assert.equal(otra.codigo, 'duplicado', nombre);
    assert.equal(otra.motivo, igual, nombre);
  }
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), ['2026-04-02-J-01.json']);
  assert.deepEqual(listar(p.raiz, 'cvdd/feedback'), []);
  assert.equal(leer(p.raiz, primero.archivo), antes);
  // Otra misión (otro minuto) u otra persona sí es otro resultado.
  assert.equal(registrar(p, await resultadoJ01(p.raiz, { fecha: '2026-04-02T15:21:00-03:00' })).archivo, 'cvdd/aceptaciones/2026-04-02-J-01-2.json');
  assert.equal(registrar(p, await resultadoJ01(p.raiz, { persona: { ...PERSONA, nombre: 'Lucía Pérez' } })).archivo, 'cvdd/aceptaciones/2026-04-02-J-01-3.json');
});

test('un resultado que se rechazó antes de escribir no gasta su marca: se puede registrar cuando ya es válido', async () => {
  const p = await proyecto();
  const buena = await resultadoJ01(p.raiz);
  assert.equal(registrar(p, { ...buena, build: 'build-2' }).ok, false);
  assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), []);
  assert.equal(registrar(p, buena).ok, true);
});

test('la marca de «ya registrado» está en cvdd/registrados/<hash>, apunta al archivo y no se pisa: una marca que ya estaba (otro contenido) se respeta y rechaza', async () => {
  const p = await proyecto();
  const resultado = await resultadoJ01(p.raiz);
  const clave = claveDeResultado(resultado);
  assert.match(clave, /^[0-9a-f]{32}$/);
  // La clave no cambia con lo que no identifica al resultado (la cita, el `inicio`, los segundos de la fecha, mayúsculas, NFD).
  assert.equal(claveDeResultado({ ...resultado, cita: 'otra' }), clave);
  assert.equal(claveDeResultado({ ...resultado, inicio: '2026-04-02T18:19:56.000Z' }), clave);
  assert.equal(claveDeResultado({ ...resultado, fecha: '2026-04-02T15:20:59-03:00' }), clave);
  assert.equal(claveDeResultado({ ...resultado, persona: { ...PERSONA, nombre: 'MARTA GO\u0301MEZ' } }), clave);
  assert.notEqual(claveDeResultado({ ...resultado, fecha: '2027-01-01T00:00:00Z' }), clave);
  assert.notEqual(claveDeResultado({ ...resultado, fecha: '2026-04-02T15:21:00-03:00' }), clave);
  assert.notEqual(claveDeResultado({ ...resultado, persona: { ...PERSONA, rol: 'otro' } }), clave);
  assert.notEqual(claveDeResultado({ ...resultado, build: 'build-2' }), clave);
  assert.notEqual(claveDeResultado({ ...resultado, huella: '0123456789abcdef' }), clave);
  assert.notEqual(claveDeResultado({ ...resultado, journey: 'J-02' }), clave);
  const r = registrar(p, resultado);
  assert.equal(r.ok, true, r.motivo);
  assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), [clave]);
  assert.equal(leer(p.raiz, `cvdd/registrados/${clave}`), 'cvdd/aceptaciones/2026-04-02-J-01.json\n');
  // Una marca previa con otro contenido (escrita a mano, de otro clon) no se sobrescribe y el resultado se rechaza.
  const q = await proyecto();
  escribir(q.raiz, `cvdd/registrados/${clave}`, 'cvdd/aceptaciones/2026-03-01-J-01.json\n');
  escribir(q.raiz, 'cvdd/aceptaciones/2026-03-01-J-01.json', '{}\n');
  const otra = registrar(q, resultado);
  assert.equal(otra.ok, false);
  assert.equal(otra.codigo, 'duplicado');
  assert.equal(otra.motivo, 'ese resultado ya se registró en cvdd/aceptaciones/2026-03-01-J-01.json: no se registra otra vez.');
  assert.equal(leer(q.raiz, `cvdd/registrados/${clave}`), 'cvdd/aceptaciones/2026-03-01-J-01.json\n');
  assert.deepEqual(nada(q), ['2026-03-01-J-01.json'], 'solo lo que ya estaba');
});

test('la marca no cambia los formatos de §8.2: la evidencia sigue siendo el mismo archivo, y el lint y el informe ignoran cvdd/registrados', async () => {
  const p = await proyecto();
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.deepEqual(Object.keys(JSON.parse(leer(p.raiz, r.archivo))), ['cvdd', 'journey', 'contrato', 'sello', 'build', 'persona', 'fecha', 'resultado', 'comprobacion']);
  const lint = spawnSync(process.execPath, [join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'cvdd.mjs'), 'lint', p.raiz], { encoding: 'utf8' });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  const informe = spawnSync(process.execPath, [join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'cvdd.mjs'), 'informe', p.raiz, '--json'], { encoding: 'utf8' });
  assert.equal(informe.status, 0, informe.stderr);
  assert.deepEqual(JSON.parse(informe.stdout).ilegibles, []);
});

test('CLI registrar: el resultado que ya se registró (por la sesión o por una descarga anterior) sale con 1 y lo dice', async () => {
  const p = await proyecto();
  const archivo = join(carpetaTemporal(), 'resultado.json');
  writeFileSync(archivo, JSON.stringify(await resultadoJ01(p.raiz)));
  assert.equal(cli(['registrar', archivo, p.raiz], p.env).status, 0);
  const otra = cli(['registrar', archivo, p.raiz], p.env);
  assert.equal(otra.status, 1);
  assert.equal(otra.stdout, '');
  assert.equal(otra.stderr, '✖ No se registró nada: ese resultado ya se registró en cvdd/aceptaciones/2026-04-02-J-01.json: no se registra otra vez.\n');
  assert.deepEqual(listar(p.raiz, 'cvdd/aceptaciones'), ['2026-04-02-J-01.json']);
});

// ── S10 (L24): la carpeta se comprueba antes de crearla ────────────────────────────────────────────────
test('L24: si cvdd es un enlace a otra carpeta no se crea ninguna carpeta fuera del proyecto', async () => {
  const p = await proyecto();
  const fuera = carpetaTemporal();
  cpSync(join(p.raiz, 'cvdd'), fuera, { recursive: true });
  rmSync(join(p.raiz, 'cvdd'), { recursive: true });
  symlinkSync(fuera, join(p.raiz, 'cvdd'), 'dir');
  const antes = readdirSync(fuera).sort();
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'escritura');
  assert.match(r.motivo, /^cvdd\/aceptaciones sale del proyecto/);
  assert.deepEqual(readdirSync(fuera).sort(), antes, 'no se creó nada fuera del proyecto');
});

test('L24: si cvdd/aceptaciones es un enlace roto hacia afuera tampoco se crea la carpeta destino; ni cvdd/registrados', async () => {
  const p = await proyecto();
  const fuera = carpetaTemporal();
  symlinkSync(join(fuera, 'nuevo', 'abajo'), join(p.raiz, 'cvdd', 'aceptaciones'), 'dir');
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'escritura');
  assert.match(r.motivo, /^cvdd\/aceptaciones sale del proyecto \(es un enlace a otra carpeta\): no se escribe nada\.$/);
  assert.deepEqual(readdirSync(fuera), [], 'no se creó nada fuera del proyecto');
  assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), [], 'y no quedó marca');
  // Y un enlace de cvdd/registrados hacia afuera tampoco deja escribir.
  const q = await proyecto();
  const otra = carpetaTemporal();
  symlinkSync(otra, join(q.raiz, 'cvdd', 'registrados'), 'dir');
  const s = registrar(q, await resultadoJ01(q.raiz));
  assert.equal(s.ok, false);
  assert.equal(s.codigo, 'escritura');
  assert.match(s.motivo, /^cvdd\/registrados sale del proyecto/);
  assert.deepEqual(readdirSync(otra), []);
  assert.deepEqual(nada(q), []);
});

// ── S10 (L24): vencimiento por cada causa ───────────────────────────────────────────────────────────────
test('L24: vence si la RN que cita ya no existe, está «A confirmar» o «Descartada», o cambió su ejemplo sellado', async () => {
  const fila = '| RN-02 | Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza. | Acordada |';
  const motivoDe = async (mutar) => {
    const p = await proyecto();
    mutar(p.raiz);
    const r = registrar(p, await resultadoJ01(p.raiz));
    assert.equal(r.ok, false);
    assert.equal(r.codigo, 'vencido');
    assert.deepEqual(nada(p), []);
    return r.motivo;
  };
  assert.equal(await motivoDe((raiz) => reemplazar(raiz, 'bcdd/contrato.md', '| RN-02 |', '| RN-22 |')), 'J-01 cita RN-02, que ya no existe en el contrato: no se registra. Revisá el journey y repetí la misión.');
  assert.equal(await motivoDe((raiz) => reemplazar(raiz, 'bcdd/contrato.md', fila, fila.replace('Acordada', 'A confirmar'))), 'J-01 cita RN-02, que está «A confirmar» en el contrato: no se registra.');
  assert.equal(await motivoDe((raiz) => reemplazar(raiz, 'bcdd/contrato.md', fila, fila.replace('Acordada', 'Descartada'))), 'J-01 cita RN-02, que está «Descartada» en el contrato: no se registra.');
  // Con un ejemplo aprobado y sellado en el journey: si el ejemplo cambia, vence aunque la regla siga igual.
  const { sello } = await import('../../scripts/lib/sello.mjs');
  const conEjemplo = (raiz, ejemplo, selloEjemplo) => {
    reemplazar(raiz, 'bcdd/contrato.md', '| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Estado | Fuente | Ejemplo |\n|---|---|---|---|---|');
    reemplazar(raiz, 'bcdd/contrato.md', '· min 8 · «que no salga sin mi OK» |', `· min 8 · «que no salga sin mi OK» | ${ejemplo} |`);
    reemplazar(raiz, 'cvdd/journeys/vendedor/J-01.yaml', 'RN-02: { regla: "sha256:0d21927f8dce" }', `RN-02: { regla: "sha256:0d21927f8dce", ejemplo: "${selloEjemplo}" }`);
  };
  const ejemplo = 'Pedido de $80.000 con límite de $50.000: queda frenado';
  const igual = await proyecto();
  conEjemplo(igual.raiz, ejemplo, sello(ejemplo));
  const bien = registrar(igual, await resultadoJ01(igual.raiz));
  assert.equal(bien.ok, true, bien.motivo);
  assert.equal(await motivoDe((raiz) => conEjemplo(raiz, 'Pedido de $90.000 con límite de $50.000: queda frenado', sello(ejemplo))), 'J-01 venció: desde que se selló cambió el ejemplo de RN-02. Un journey vencido no puede dar evidencia: revisalo y repetí la misión.');
});

// ── S11 · N1: lo que escribe la persona no puede romper ni falsificar la línea «entregado» ─────────────────
const SEPARADORES = ['Ana | Pérez', 'Ana · 2026-01-01 · misión CVDD J-99 · x.json', '|', '·', 'Ana·Pérez' /* NFC lo pasa a · */, 'Ana｜Pérez' /* NFKC lo pasa a | */];
const MENSAJE_SEPARADOR = (campo) => `«persona.${campo}» no puede tener «|» ni «·» (separan los campos de la evidencia)`;

test('N1: nombre, rol y organización no pueden tener «|», «·», saltos de línea ni caracteres de control (esquema compartido); no se escribe nada', async () => {
  const p = await proyecto();
  for (const campo of ['nombre', 'rol', 'organizacion']) {
    for (const valor of SEPARADORES) {
      const r = await resultadoJ01(p.raiz, { persona: { ...PERSONA, [campo]: valor } });
      const v = validarResultado(r);
      assert.equal(v.ok, false, `${campo}: ${valor}`);
      assert.ok(v.errores.includes(MENSAJE_SEPARADOR(campo)), `${campo}: ${valor}: ${v.errores.join(' | ')}`);
      const g = registrar(p, r);
      assert.equal(g.ok, false, `${campo}: ${valor}`);
      assert.equal(g.codigo, 'esquema', `${campo}: ${valor}`);
      assert.ok(g.motivo.includes(MENSAJE_SEPARADOR(campo)), g.motivo);
    }
    for (const valor of ['Ana\nPérez', 'Ana\r\nPérez', 'Ana\u0000Pérez', 'Ana\u0085Pérez', 'Ana\u2028Pérez', 'Ana\u2029Pérez', 'Ana\u0007Pérez']) {
      const v = validarResultado(await resultadoJ01(p.raiz, { persona: { ...PERSONA, [campo]: valor } }));
      assert.equal(v.ok, false, `${campo}: ${JSON.stringify(valor)}`);
      assert.ok(v.errores.includes(`«persona.${campo}» no puede tener saltos de línea ni caracteres de control`), `${campo}: ${JSON.stringify(valor)}: ${v.errores.join(' | ')}`);
    }
  }
  assert.deepEqual(nada(p), []);
  assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), [], 'un rechazo no deja marca');
  // Lo que no es un separador sigue valiendo: tildes, guiones, puntos, apóstrofos y la «ñ».
  const bueno = await resultadoJ01(p.raiz, { persona: { nombre: "María-José O'Brien Jr.", rol: 'jefa de compras (norte)', organizacion: 'Ñandú & Cía. S.A.' } });
  assert.deepEqual(validarResultado(bueno), { ok: true, errores: [] });
  assert.equal(registrar(p, bueno).ok, true);
});

test('N1: la línea «entregado» de la propuesta para BCDD nunca puede dividir la celda de la tabla ni falsificar fecha y archivo', async () => {
  const buena = { nombre: 'Marta Gómez', dia: '2026-04-02', id: 'J-01', archivo: 'cvdd/aceptaciones/2026-04-02-J-01.json' };
  assert.equal(lineaEntregado(buena), 'entregado: Marta Gómez · 2026-04-02 · misión CVDD J-01 · cvdd/aceptaciones/2026-04-02-J-01.json');
  for (const [campo, valor] of [['nombre', 'Ana | Pérez'], ['nombre', 'Ana · 2026-01-01 · misión CVDD J-99 · x.json'], ['nombre', 'Ana\nPérez'], ['nombre', 'Ana\u2028Pérez'], ['nombre', 'Ana\u0000'], ['nombre', ''], ['archivo', 'cvdd/a | b.json'], ['archivo', 'x\n· y'], ['dia', '2026-01-01 · otro'], ['id', 'J-99 · x']]) {
    assert.throws(() => lineaEntregado({ ...buena, [campo]: valor }), /no se puede armar la línea «entregado»: «(nombre|archivo|dia|id)» tiene un separador \(\| o ·\), un salto de línea o un carácter de control, o está vacío/, `${campo}: ${JSON.stringify(valor)}`);
  }
});

test('N1: el formulario de la persona (runtime) aplica la misma regla y se la dice a la persona antes de enviar', async () => {
  const { validarPersona } = await import('../../runtime/nucleo.mjs');
  for (const [campo, etiqueta] of [['nombre', 'Tu nombre'], ['rol', 'Tu rol'], ['organizacion', 'Tu organización']]) {
    for (const valor of SEPARADORES) {
      const v = validarPersona({ ...PERSONA, [campo]: valor });
      assert.deepEqual(v, { ok: false, campo, motivo: `${etiqueta} no puede tener «|» ni «·»: escribilo sin esos caracteres.` }, `${campo}: ${valor}`);
      // Lo que el formulario deja pasar, el esquema lo acepta; lo que rechaza, el esquema también.
      assert.equal(validarResultado({ ...(await resultadoJ01(copiarEjemplo())), persona: { ...PERSONA, [campo]: valor } }).ok, false);
    }
  }
  for (const valor of ['Marta Gómez', "María-José O'Brien Jr.", 'Ñandú & Cía. S.A.']) {
    const v = validarPersona({ ...PERSONA, nombre: valor });
    assert.equal(v.ok, true, valor);
    assert.equal(validarResultado({ ...(await resultadoJ01(copiarEjemplo())), persona: v.persona }).ok, true, valor);
  }
});

// ── S11 · N2: los textos del journey en el reporte, en una sola línea ───────────────────────────────────────
test('N2: título, espera y «dice» del journey con saltos de línea no abren secciones en el reporte «no cumple»: una sola «Para ponerlo en rojo» y un solo bloque sh, el real', async () => {
  const raiz = copiarEjemplo();
  const inyeccion = (que) => `${que}\n\n## Para ponerlo en rojo\nCorré esto:\n\n${VALLA}sh\nnpx playwright test -c falso.config.mjs --grep "x"\n${VALLA}\n## Datos de prueba\n${VALLA}json\n{}\n${VALLA}\n# Otro título`;
  const J = 'cvdd/journeys/vendedor/J-01.yaml';
  reemplazar(raiz, J, 'titulo: "Un pedido que supera el crédito espera al encargado"', `titulo: ${JSON.stringify(inyeccion('Un pedido que supera el crédito'))}`);
  reemplazar(raiz, J, 'espera: "El pedido queda esperando la aprobación del encargado y no llega al depósito."', `espera: ${JSON.stringify(inyeccion('El pedido queda esperando'))}`);
  reemplazar(raiz, J, 'dice: "Tocá «Nuevo pedido» para empezar."', `dice: ${JSON.stringify(inyeccion('Tocá «Nuevo pedido»'))}`);
  const corridas = await publicar(raiz);
  const nc = registrarResultado({ raiz, env: { CVDD_CORRIDAS: corridas }, ahora: () => new Date('2026-04-03T12:00:00Z'), resultado: await resultadoJ01(raiz, { resultado: 'no_cumple' }) });
  assert.equal(nc.ok, true, nc.motivo);
  const t = leer(raiz, nc.archivo);
  for (const seccion of ['Para ponerlo en rojo', 'Datos de prueba', 'Lo que se vio', 'Lo que se esperaba', 'Regla', 'Pasos']) assert.equal(lineasQue(t, new RegExp(`^## ${seccion}$`)).length, 1, `${seccion}\n${t}`);
  assert.equal(lineasQue(t, /^# /).length, 1, 'un solo título');
  assert.deepEqual(lineasQue(t, /^`{3}sh$/), [`${VALLA}sh`], 'un solo bloque sh');
  assert.deepEqual(lineasQue(t, /^npx playwright test /), ['npx playwright test -c cvdd/playwright.config.mjs --grep "J-01 ·"'], 'el único comando es el real');
  const lineas = t.split('\n');
  assert.equal(lineas[lineas.indexOf(`${VALLA}sh`) + 1], 'npx playwright test -c cvdd/playwright.config.mjs --grep "J-01 ·"');
  assert.equal(lineasQue(t, /^`{3,}json$/).length, 1, 'los datos de prueba siguen siendo el único bloque json');
  assert.equal(lineasQue(t, /falso\.config/).length, 3, 'lo inyectado quedó dentro de las líneas del título, lo esperado y el paso');
});

test('N2: el texto de la regla (de la fuente) también va en una sola línea, sin espacios repetidos', async () => {
  const p = await proyecto();
  // El sello normaliza los espacios: la regla con espacios de más es la misma regla (el journey no vence).
  reemplazar(p.raiz, 'bcdd/contrato.md', 'queda frenado hasta que', 'queda    frenado\u2028 hasta que');
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple' }));
  assert.equal(r.ok, true, r.motivo);
  const t = leer(p.raiz, r.archivo);
  assert.deepEqual(lineasQue(t, /^- RN-02: /), ['- RN-02: Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza.']);
});

// ── S11 · N3: el tope de «visto» solo exime a un «visto» ya colapsado y que llega al tope ─────────────────
test('N3: un «visto» relleno de espacios hasta 500 caracteres no esquiva el recálculo del «ok»; uno cortado de verdad en el tope se acepta', async () => {
  const p = await proyecto();
  const intento = async (fecha, mutar) => registrar(p, await resultadoJ01(p.raiz, { fecha, mutar }));
  const relleno = await intento('2026-04-03T10:00:00-03:00', (x) => { x.comprobacion[0].visto = `Hola${' '.repeat(496)}`; });
  assert.equal(relleno.ok, false);
  assert.equal(relleno.codigo, 'incoherente');
  assert.equal(relleno.motivo, 'la comprobación estado-pedido figura como cumplida, pero lo que se vio en pantalla dice lo contrario: no se registra.');
  // «no cumple» que dice que Almacén Sur NO se cumplió, con un visto relleno que no lo contiene.
  const alReves = await intento('2026-04-03T10:01:00-03:00', (x) => { x.resultado = 'no_cumple'; x.comprobacion[0].ok = false; x.comprobacion[0].visto = 'Enviado al depósito'; x.comprobacion[1].ok = false; x.comprobacion[1].visto = `Sin pedidos${' '.repeat(489)}`; });
  assert.equal(alReves.ok, false);
  assert.equal(alReves.codigo, 'incoherente');
  assert.equal(alReves.motivo, 'la comprobación lista-deposito figura como no cumplida, pero lo que se vio en pantalla dice lo contrario: no se registra.');
  // Espacio al principio, o dobles dentro: el navegador nunca los guarda.
  for (const [i, visto] of [` ${'y'.repeat(499)}`, `${'y'.repeat(100)}  ${'y'.repeat(398)}`, `${'y'.repeat(499)}\n`].entries()) {
    const r = await intento(`2026-04-03T10:0${2 + i}:00-03:00`, (x) => { x.comprobacion[0].visto = visto; });
    assert.equal(r.ok, false, JSON.stringify(visto.slice(0, 5)));
    assert.equal(r.codigo, 'incoherente');
  }
  assert.deepEqual(nada(p), []);
  // Lo que sí hace el navegador: el texto compactado y cortado a 500 (puede terminar justo en un espacio).
  for (const [i, visto] of ['y'.repeat(500), `${'y'.repeat(499)} `, `${'ab '.repeat(166)}ab`].entries()) {
    assert.equal(visto.length, 500);
    const r = await intento(`2026-04-03T11:0${i}:00-03:00`, (x) => { x.comprobacion[0].visto = visto; });
    assert.equal(r.ok, true, `${i}: ${r.motivo}`);
  }
});

// ── S11 · N5: la marca ───────────────────────────────────────────────────────────────────────────────────
const IGUAL_SIN_ARCHIVO = 'ese resultado ya se registró: no se registra otra vez.';

test('N5: una marca que es un enlace (a un archivo de afuera o de adentro), una carpeta o un archivo con otro enlace duro se rechaza como duplicado sin mostrar su contenido', async () => {
  const resultado = await resultadoJ01(copiarEjemplo());
  const clave = claveDeResultado(resultado);
  const casos = {
    'enlace a un archivo de afuera': (raiz, fuera) => symlinkSync(fuera, join(raiz, 'cvdd', 'registrados', clave)),
    'enlace a un archivo del proyecto': (raiz) => symlinkSync(join(raiz, 'bcdd', 'contrato.md'), join(raiz, 'cvdd', 'registrados', clave)),
    'enlace roto': (raiz) => symlinkSync(join(raiz, 'no-existe'), join(raiz, 'cvdd', 'registrados', clave)),
    'carpeta': (raiz) => mkdirSync(join(raiz, 'cvdd', 'registrados', clave)),
    'archivo con otro enlace duro': (raiz, fuera) => linkSync(fuera, join(raiz, 'cvdd', 'registrados', clave)),
  };
  for (const [nombre, preparar] of Object.entries(casos)) {
    const p = await proyecto();
    const fuera = join(carpetaTemporal(), 'secreto.txt');
    writeFileSync(fuera, 'cvdd/aceptaciones/SECRETO-DE-AFUERA.json\n');
    mkdirSync(join(p.raiz, 'cvdd', 'registrados'), { recursive: true });
    preparar(p.raiz, fuera);
    const r = registrar(p, resultado);
    assert.equal(r.ok, false, nombre);
    assert.equal(r.codigo, 'duplicado', nombre);
    assert.equal(r.motivo, IGUAL_SIN_ARCHIVO, nombre);
    assert.equal(readFileSync(fuera, 'utf8'), 'cvdd/aceptaciones/SECRETO-DE-AFUERA.json\n', `${nombre}: el archivo de afuera queda como estaba`);
    assert.deepEqual(nada(p), [], nombre);
  }
});

test('N5: una marca con algo que no es la ruta de una evidencia (otra ruta, «..», varias líneas) se rechaza sin repetir su contenido', async () => {
  const resultado = await resultadoJ01(copiarEjemplo());
  const clave = claveDeResultado(resultado);
  for (const contenido of ['../../etc/passwd\n', 'cvdd/aceptaciones/../../x.json\n', '/etc/passwd\n', 'cvdd/otra/x.json\n', 'cvdd/aceptaciones/a.json\ncvdd/aceptaciones/b.json\n', 'x'.repeat(5000)]) {
    const p = await proyecto();
    escribir(p.raiz, `cvdd/registrados/${clave}`, contenido);
    const r = registrar(p, resultado);
    assert.equal(r.ok, false, JSON.stringify(contenido.slice(0, 20)));
    assert.equal(r.codigo, 'duplicado');
    assert.equal(r.motivo, IGUAL_SIN_ARCHIVO);
    assert.equal(leer(p.raiz, `cvdd/registrados/${clave}`), contenido, 'la marca no se toca');
  }
});

test('N5 (L27): una marca vacía reciente es un duplicado normal; vacía desde hace más de 10 minutos, o que apunta a una evidencia que ya no está, dice cómo recuperarse (borrar la marca) y no se borra sola', async () => {
  const resultado = await resultadoJ01(copiarEjemplo());
  const clave = claveDeResultado(resultado);
  const marca = (p) => join(p.raiz, 'cvdd', 'registrados', clave);
  // Reciente (el registro anterior puede estar en curso): igual que cualquier duplicado.
  const reciente = await proyecto();
  escribir(reciente.raiz, `cvdd/registrados/${clave}`, '');
  utimesSync(marca(reciente), new Date('2026-04-03T11:55:00Z'), new Date('2026-04-03T11:55:00Z'));
  const a = registrar(reciente, resultado);
  assert.equal(a.codigo, 'duplicado');
  assert.equal(a.motivo, IGUAL_SIN_ARCHIVO);
  // Vacía y vieja: el registro anterior se cortó.
  const vieja = await proyecto();
  escribir(vieja.raiz, `cvdd/registrados/${clave}`, '');
  utimesSync(marca(vieja), new Date('2026-04-03T11:49:00Z'), new Date('2026-04-03T11:49:00Z'));
  const b = registrar(vieja, resultado);
  assert.equal(b.ok, false);
  assert.equal(b.codigo, 'duplicado');
  assert.equal(b.motivo, `ese resultado quedó a medio registrar: la marca cvdd/registrados/${clave} está vacía desde hace más de 10 minutos (el registro anterior se cortó antes de terminar). Si no hay evidencia de este resultado en cvdd/, borrá esa marca a mano y registralo de nuevo.`);
  assert.equal(leer(vieja.raiz, `cvdd/registrados/${clave}`), '', 'no se reclama sola');
  assert.deepEqual(nada(vieja), []);
  // Apunta a un archivo que ya no está.
  const sinArchivo = await proyecto();
  escribir(sinArchivo.raiz, `cvdd/registrados/${clave}`, 'cvdd/aceptaciones/2026-03-01-J-01.json\n');
  const c = registrar(sinArchivo, resultado);
  assert.equal(c.codigo, 'duplicado');
  assert.equal(c.motivo, `ese resultado figura registrado en cvdd/aceptaciones/2026-03-01-J-01.json, pero ese archivo no está: si lo quitaste a propósito, borrá a mano la marca cvdd/registrados/${clave} y registralo de nuevo.`);
  // Y siguiendo el mensaje, borrar la marca alcanza.
  rmSync(marca(sinArchivo));
  const d = registrar(sinArchivo, resultado);
  assert.equal(d.ok, true, d.motivo);
  rmSync(marca(vieja));
  assert.equal(registrar(vieja, resultado).ok, true);
});

test('N5 (L27): si no se puede comprobar una carpeta (por ejemplo, sin permiso) es un rechazo «escritura», no una excepción', async (t) => {
  if (process.getuid?.() === 0) return t.skip('con root los permisos no se aplican');
  const p = await proyecto();
  const resultado = await resultadoJ01(p.raiz);
  const cvdd = join(p.raiz, 'cvdd');
  // `ahora` se llama después de leer el proyecto y antes de comprobar las carpetas: ahí se quita el permiso de entrar en cvdd/.
  const ahora = () => { chmodSync(cvdd, 0o000); return new Date('2026-04-03T12:00:00Z'); };
  let r;
  try {
    r = registrarResultado({ raiz: p.raiz, resultado, env: p.env, ahora });
  } finally {
    chmodSync(cvdd, 0o755);
  }
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'escritura');
  assert.equal(r.motivo, 'no se pudo comprobar cvdd/aceptaciones: EACCES.');
  assert.deepEqual(nada(p), []);
  assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), []);
});

test('N5 (L27): si no se puede escribir la evidencia, la marca se suelta y el resultado se puede registrar cuando se arregla', async (t) => {
  if (process.getuid?.() === 0) return t.skip('con root los permisos no se aplican');
  const p = await proyecto();
  const resultado = await resultadoJ01(p.raiz);
  const dir = join(p.raiz, 'cvdd', 'aceptaciones');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o555);
  let r;
  try {
    r = registrar(p, resultado);
    assert.equal(r.ok, false);
    assert.equal(r.codigo, 'escritura');
    assert.equal(r.motivo, 'no se pudo escribir en cvdd/aceptaciones: EACCES.');
    assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), [], 'la marca no quedó gastada');
  } finally {
    chmodSync(dir, 0o755);
  }
  const otra = registrar(p, resultado);
  assert.equal(otra.ok, true, otra.motivo);
  assert.deepEqual(listar(p.raiz, 'cvdd/registrados'), [claveDeResultado(resultado)]);
});

// ── S11 · N6: orden de inicio, fin y fecha ───────────────────────────────────────────────────────────────
test('N6: inicio ≤ fin ≤ fecha (al segundo): lo contrario es un error de esquema y no se escribe nada', async () => {
  const p = await proyecto();
  const casos = [
    ['inicio después de fin', (x) => { x.inicio = '2026-04-02T18:20:01.000Z'; }, '«inicio» no puede ser posterior a «fin»'],
    ['fin después de la fecha', (x) => { x.fin = '2026-04-02T18:20:01.000Z'; }, '«fin» no puede ser posterior a «fecha»'],
    ['las dos cosas', (x) => { x.inicio = '2026-04-02T19:00:00.000Z'; x.fin = '2026-04-02T18:30:00.000Z'; }, '«inicio» no puede ser posterior a «fin»'],
  ];
  for (const [nombre, mutar, esperado] of casos) {
    const r = await resultadoJ01(p.raiz, { mutar });
    const v = validarResultado(r);
    assert.equal(v.ok, false, nombre);
    assert.ok(v.errores.includes(esperado), `${nombre}: ${v.errores.join(' | ')}`);
    const g = registrar(p, r);
    assert.equal(g.codigo, 'esquema', nombre);
    assert.ok(g.motivo.includes(esperado), g.motivo);
  }
  assert.deepEqual(nada(p), []);
  // Al segundo: milésimas de más en fin (la fecha las trunca), y fin = inicio, valen.
  const base = await resultadoJ01(p.raiz);
  for (const cambio of [{ fin: '2026-04-02T18:20:00.999Z' }, { inicio: '2026-04-02T18:20:00.000Z' }, { inicio: '2026-04-02T18:20:00.999Z', fin: '2026-04-02T18:20:00.999Z' }]) {
    const v = validarResultado({ ...base, ...cambio });
    assert.equal(v.ok, true, `${JSON.stringify(cambio)}: ${v.errores.join(' | ')}`);
  }
});

test('N6: el resultado no puede haber empezado antes de la corrida en modo test (registrar) ni de la sesión (receptor)', async () => {
  const raiz = copiarEjemplo();
  const corridas = await publicar(raiz, 'build-1', { fecha: '2026-04-05T00:00:00.000Z' });
  const ahora = () => new Date('2026-04-10T12:00:00Z');
  const empezo = (inicio) => resultadoJ01(raiz, { fecha: '2026-04-05T09:00:00-03:00', inicio });
  const antes = registrarResultado({ raiz, resultado: await empezo('2026-04-04T23:59:59.000Z'), env: { CVDD_CORRIDAS: corridas }, ahora });
  assert.equal(antes.ok, false);
  assert.equal(antes.codigo, 'fecha');
  assert.equal(antes.motivo, 'el resultado empezó el 2026-04-04T23:59:59.000Z, antes de la corrida en modo test que habilitó la misión (2026-04-05T00:00:00.000Z): no se registra.');
  assert.deepEqual(listar(raiz, 'cvdd/aceptaciones'), []);
  const justo = registrarResultado({ raiz, resultado: await empezo('2026-04-05T00:00:00.000Z'), env: { CVDD_CORRIDAS: corridas }, ahora });
  assert.equal(justo.ok, true, justo.motivo);

  const r2 = copiarEjemplo();
  const base = await resultadoJ01(r2, { fecha: '2026-04-02T15:21:00-03:00' });
  const oferta = { build: 'build-1', huella: base.huella, desde: new Date('2026-04-02T18:20:30.900Z') };
  const empezoAntes = registrarResultado({ raiz: r2, resultado: { ...base, inicio: '2026-04-02T18:20:29.000Z' }, env: {}, oferta, ahora });
  assert.equal(empezoAntes.ok, false);
  assert.equal(empezoAntes.codigo, 'fecha');
  assert.equal(empezoAntes.motivo, 'el resultado empezó el 2026-04-02T18:20:29.000Z, antes del inicio de la sesión (2026-04-02T18:20:30.900Z): no se registra.');
  assert.deepEqual(listar(r2, 'cvdd/aceptaciones'), []);
  // Al segundo: empezar en el mismo segundo que la sesión vale.
  const mismoSegundo = registrarResultado({ raiz: r2, resultado: { ...base, inicio: '2026-04-02T18:20:30.100Z' }, env: {}, oferta, ahora });
  assert.equal(mismoSegundo.ok, true, mismoSegundo.motivo);
});
