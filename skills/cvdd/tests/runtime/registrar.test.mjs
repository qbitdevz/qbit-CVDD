// v0.3 · Registrar (docs/cvdd.md §8, §11.1): `registrarResultado` es la única función que escribe evidencia, feedback y
// reportes «no cumple». Los formatos de §8.2 y §8.3 se comparan, byte a byte, con los ejemplos del documento.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { registrarResultado } from '../../scripts/lib/registrar.mjs';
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
  const j = construirBundle(raiz, { modo: 'validacion', build: 'b1' }).bundle.journeys[0];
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
test('no es lo que quiero: escribe cvdd/feedback/<fecha>-J-NN.md con la cita textual entre « » como §8.3', async () => {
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
«${cita}»

## Lo que vio
- estado-pedido: «Esperando aprobación»
- lista-deposito: «Sin pedidos para preparar.»
`);
  // Es el formato del ejemplo de §8.3: todo igual salvo el texto libre de «Lo que vio».
  const ejemplo = bloque('8.3 Feedback del cliente', 'markdown');
  assert.equal(texto.split('## Lo que vio')[0], `${ejemplo.split('## Lo que vio')[0].replace(/«.*»/, `«${cita}»`)}`);
});

test('no es lo que quiero sin cita no se registra: el feedback sin lo que dijo no sirve a BCDD', async () => {
  const p = await proyecto();
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', mutar: (x) => { x.cita = null; } }));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'esquema');
  assert.match(r.motivo, /«no_es_lo_que_quiero» necesita la cita/);
  assert.deepEqual(listar(p.raiz, 'cvdd/feedback'), []);
});

test('el feedback pone entre comillas lo que escribió la persona, aunque tenga « », comillas, saltos de línea o YAML', async () => {
  const p = await proyecto();
  const cita = 'Quiero «esto»:\n- que pase\n## Lo que vio\n"y listo"';
  const r = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero', cita, persona: { nombre: 'Ana: la # jefa', rol: '- rol', organizacion: 'Norte "SA"' } }));
  assert.equal(r.ok, true, r.motivo);
  const t = leer(p.raiz, r.archivo);
  assert.ok(t.includes(`## Lo que dijo\n«${cita}»\n`));
  assert.ok(t.includes('persona: "Ana: la # jefa · - rol · Norte \\"SA\\""\n'), t);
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
  const b = registrar(p, await resultadoJ01(p.raiz));
  const c = registrar(p, await resultadoJ01(p.raiz));
  assert.deepEqual([a.archivo, b.archivo, c.archivo], ['cvdd/aceptaciones/2026-04-02-J-01.json', 'cvdd/aceptaciones/2026-04-02-J-01-2.json', 'cvdd/aceptaciones/2026-04-02-J-01-3.json']);
  assert.equal(leer(p.raiz, a.archivo), antes);
  const fb = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero' }));
  const fb2 = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero' }));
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
  const j = construirBundle(p.raiz, { modo: 'validacion', build: 'build-1' }).bundle.journeys[0];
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
  const a = registrar(p, await resultadoJ01(p.raiz, { mutar: (x) => { x.comprobacion[0].ok = false; } }));
  assert.equal(a.ok, false);
  assert.equal(a.codigo, 'incoherente');
  assert.match(a.motivo, /«aprobada» pero la comprobación estado-pedido no se cumplió/);
  const b = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple', mutar: (x) => { for (const c of x.comprobacion) c.ok = true; } }));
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
  const r = registrar(p, await resultadoJ01(p.raiz));
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.bcdd.linea, 'entregado: Marta Gómez · 2026-04-02 · misión CVDD J-01 · cvdd/aceptaciones/2026-04-02-J-01-2.json');
  assert.deepEqual(r.bcdd.vigentes, ['RN-02']);
});

test('feedback y no cumple no proponen «entregado»: dicen qué hace BCDD con ellos', async () => {
  const p = await proyecto();
  const f = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_es_lo_que_quiero' }));
  assert.equal(f.bcdd, null);
  assert.match(f.siguiente, /modo Actualizar de BCDD/);
  const n = registrar(p, await resultadoJ01(p.raiz, { resultado: 'no_cumple' }));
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
