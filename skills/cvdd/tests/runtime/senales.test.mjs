// `mision.mjs sesion` y las señales (docs/cvdd.md §7.2, §11.1): los espacios de prueba se descartan con Ctrl+C
// (SIGINT), SIGTERM o SIGHUP en cualquier momento —también mientras se siembra: SIGTERM y SIGHUP abandonan al instante,
// SIGINT espera una vez— y cerrar la entrada no termina la sesión cuando no es una terminal. Se corre el CLI de verdad con un adaptador lento que deja registro.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { maxHorasSesion, maxSegundosCrear } from '../../scripts/mision.mjs';
import { registrarCorrida } from '../../scripts/playwright/publicacion.mjs';
import { carpetaTemporal, copiarEjemplo, escribir, journeyYaml, limpiar, RAIZ_REPO } from './helpers.mjs';

const CLI = join(RAIZ_REPO, 'skills', 'cvdd', 'scripts', 'mision.mjs');
const SIEMBRA = join(RAIZ_REPO, 'skills', 'cvdd', 'tests', 'runtime', 'siembra-lenta.mjs');
const BUILD = 'build-1';
const hijos = [];
afterEach(() => {
  for (const h of hijos.splice(0)) if (h.exitCode === null) h.kill('SIGKILL');
  limpiar();
});

// Un proyecto con dos misiones listas (J-01 y J-02) y el adaptador lento; el entorno es local y no hay servidor.
function proyecto() {
  const raiz = copiarEjemplo();
  escribir(raiz, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['mision'] }));
  const corridas = join(carpetaTemporal(), 'corridas');
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD, entorno: 'staging' });
  for (const j of bundle.journeys) registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build: BUILD, resultado: 'passed' });
  const log = join(carpetaTemporal(), 'siembra.log');
  writeFileSync(log, '');
  const env = { ...process.env, CVDD_BUILD: BUILD, CVDD_CORRIDAS: corridas, CVDD_ENTORNO: 'http://127.0.0.1:9', CVDD_SIEMBRA: SIEMBRA, CVDD_LOG_SIEMBRA: log, CVDD_URL_PRODUCCION: '' };
  return { raiz, env, log, lineas: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

// Lo que se dice al recibir la primera señal mientras se siembra.
const avisoParada = (senal) => `Recibí ${senal}: la siembra se detiene en cuanto termine la creación en curso y se descartan los espacios ya creados. Si esa creación no termina, mandá otra señal (Ctrl+C) para dejar de esperar.\n`;

// Las sesiones de prueba llevan un tiempo máximo corto (0.1 h) salvo que la prueba pida otro: si una falla a medias, se cierra sola.
function lanzar(p, { stdin = 'pipe', extra = {}, args = [] } = {}) {
  const hijo = spawn(process.execPath, [CLI, 'sesion', p.raiz, ...(args.includes('--max-horas') || extra.CVDD_SESION_MAX_H !== undefined ? [] : ['--max-horas', '0.1']), ...args], { env: { ...p.env, ...extra }, stdio: [stdin, 'pipe', 'pipe'] });
  hijos.push(hijo);
  const r = { hijo, salida: '', error: '' };
  hijo.stdout.on('data', (d) => { r.salida += d; });
  hijo.stderr.on('data', (d) => { r.error += d; });
  // Un proceso que no termina (una señal que no se atendió) no cuelga la prueba: a los 30 s se lo mata y la prueba falla.
  const reloj = setTimeout(() => hijo.kill('SIGKILL'), 30_000);
  r.cierre = new Promise((ok) => hijo.on('close', (codigo, senal) => { clearTimeout(reloj); ok({ codigo, senal }); }));
  return r;
}

async function esperar(condicion, descripcion, ms = 20_000) {
  const inicio = Date.now();
  while (!condicion()) {
    if (Date.now() - inicio > ms) throw new Error(`se esperaba: ${descripcion}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

test('D2: una señal a mitad de la siembra descarta lo ya creado y lo que estaba en curso, no entrega enlaces y sale con 1', async () => {
  const p = proyecto();
  const r = lanzar(p);
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  assert.deepEqual(p.lineas(), ['CREANDO J-01', 'CREAR J-01-1', 'CREANDO J-02']);
  r.hijo.kill('SIGINT');
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null, 'el proceso no murió por la señal: la atendió');
  assert.equal(codigo, 1, r.error);
  const lineas = p.lineas();
  assert.ok(lineas.includes('CREAR J-02-2'), 'la creación en curso terminó');
  assert.ok(lineas.includes('DESCARTAR J-01-1'), lineas.join('\n'));
  assert.ok(lineas.includes('DESCARTAR J-02-2'), lineas.join('\n'));
  assert.equal(r.salida.includes('Mensaje para el cliente'), false);
  assert.equal(r.salida.includes('http://'), false, 'no se entregó ningún enlace');
  assert.equal(r.error, `${avisoParada('SIGINT')}Interrumpido (SIGINT) antes de entregar los enlaces: se descartaron 2 espacios de prueba.\n`);
});

test('D2: SIGINT con el primer espacio todavía en curso lo descarta cuando vuelve', async () => {
  const p = proyecto();
  const r = lanzar(p);
  await esperar(() => p.lineas().includes('CREANDO J-01'), 'J-01 en curso');
  r.hijo.kill('SIGINT');
  const { codigo } = await r.cierre;
  assert.equal(codigo, 1, r.error);
  assert.deepEqual(p.lineas().filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'DESCARTAR J-01-1']);
  assert.equal(r.error, `${avisoParada('SIGINT')}Interrumpido (SIGINT) antes de entregar los enlaces: se descartó 1 espacio de prueba.\n`);
});

// S9: una sola SIGTERM o SIGHUP (docker stop, timeout, cancelar un CI: a los pocos segundos viene SIGKILL) no espera a la
// creación en curso: descarta lo ya creado, avisa y sale con 1 enseguida.
for (const senal of ['SIGTERM', 'SIGHUP']) {
  test(`S9: una sola ${senal} con el crear colgado descarta lo ya creado, avisa con la señal y sale con 1 enseguida`, async () => {
    const p = proyecto();
    const r = lanzar(p, { extra: { CVDD_SIEMBRA_COLGAR: 'J-02' } });
    await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 colgado');
    const t0 = Date.now();
    r.hijo.kill(senal);
    const { codigo, senal: murio } = await r.cierre;
    assert.ok(Date.now() - t0 < 2000, `salió a los ${Date.now() - t0} ms`);
    assert.equal(murio, null, 'el proceso no murió por la señal: la atendió');
    assert.equal(codigo, 1, r.error);
    assert.deepEqual(p.lineas().filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'DESCARTAR J-01-1'], p.lineas().join('\n'));
    assert.equal(r.error, `Se dejó de esperar (${senal}): se descartó 1 espacio de prueba, pero la creación de la misión J-02 estaba en curso y no se pudo confirmar: puede haber quedado un espacio de prueba sin descartar. Revisalo y borralo a mano en el entorno de pruebas.\n`);
    assert.equal(r.salida.includes('http://'), false, 'no se entregó ningún enlace');
  });
}

test('S9: SIGTERM con una creación lenta (no colgada) también abandona al instante: lo ya creado se descarta y sale con 1', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_MS: '1500' } });
  await esperar(() => p.lineas().includes('CREAR J-01-1') && p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  const t0 = Date.now();
  r.hijo.kill('SIGTERM');
  const { codigo } = await r.cierre;
  assert.ok(Date.now() - t0 < 1200, `salió a los ${Date.now() - t0} ms: no esperó a la creación en curso`);
  assert.equal(codigo, 1, r.error);
  assert.match(r.error, /^Se dejó de esperar \(SIGTERM\): se descartó 1 espacio de prueba, pero la creación de la misión J-02 estaba en curso/);
  assert.ok(p.lineas().includes('DESCARTAR J-01-1'));
});

test('D2: una segunda señal mientras se descarta no interrumpe el descarte', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_MS: '300', CVDD_DESCARTE_MS: '400' } });
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  r.hijo.kill('SIGINT');
  await esperar(() => p.lineas().some((l) => l.startsWith('DESCARTANDO ')), 'el descarte empezó');
  r.hijo.kill('SIGINT');
  r.hijo.kill('SIGTERM');
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null);
  assert.equal(codigo, 1, r.error);
  const lineas = p.lineas();
  assert.ok(lineas.includes('DESCARTAR J-01-1') && lineas.includes('DESCARTAR J-02-2'), lineas.join('\n'));
  assert.match(r.error, /Ya se están descartando los espacios de prueba/);
  // La primera señal, durante la siembra, avisó que se detiene tras la creación en curso: el aviso de «ya se están
  // descartando» es solo del descarte de verdad (y no se dice una vez por cada señal que llega mientras se siembra).
  assert.equal(r.error.startsWith(avisoParada('SIGINT')), true, r.error);
  assert.equal(r.error.split('Ya se están descartando').length - 1, 2, 'una vez por cada señal durante el descarte');
});

test('hung crear: la primera señal avisa que se detiene tras la creación en curso, y no habla de descarte', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_COLGAR: 'J-02' } });
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 colgado');
  r.hijo.kill('SIGINT');
  await esperar(() => r.error.includes('se detiene en cuanto termine la creación en curso'), 'el aviso de parada');
  assert.equal(r.error, avisoParada('SIGINT'));
  await pausa(600);
  assert.equal(r.hijo.exitCode, null, 'sigue esperando la creación en curso');
  assert.equal(p.lineas().some((l) => l.startsWith('DESCARTA')), false, 'todavía no se descartó nada');
  assert.equal(r.error.includes('Ya se están descartando'), false);
  r.hijo.kill('SIGKILL');
  await r.cierre;
});

test('hung crear: la segunda señal deja de esperar, descarta lo ya creado, avisa de la creación sin confirmar y sale con 1', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_COLGAR: 'J-02' } });
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 colgado');
  r.hijo.kill('SIGINT');
  await esperar(() => r.error.includes('se detiene en cuanto termine'), 'el aviso de parada');
  r.hijo.kill('SIGTERM');
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null, 'el proceso no murió por la señal: la atendió');
  assert.equal(codigo, 1, r.error);
  const lineas = p.lineas();
  assert.deepEqual(lineas.filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'DESCARTAR J-01-1'], lineas.join('\n'));
  assert.equal(lineas.includes('CREAR J-02-2'), false);
  assert.equal(r.error, `${avisoParada('SIGINT')}Se dejó de esperar (SIGTERM): se descartó 1 espacio de prueba, pero la creación de la misión J-02 estaba en curso y no se pudo confirmar: puede haber quedado un espacio de prueba sin descartar. Revisalo y borralo a mano en el entorno de pruebas.\n`);
  assert.equal(r.error.includes('Ya se están descartando'), false);
  assert.equal(r.salida.includes('http://'), false, 'no se entregó ningún enlace');
});

test('hung crear: colgado el primer espacio, SIGINT y luego SIGHUP salen con 1 sin nada que descartar', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_COLGAR: 'J-01' } });
  await esperar(() => p.lineas().includes('CREANDO J-01'), 'J-01 colgado');
  r.hijo.kill('SIGINT');
  await esperar(() => r.error.includes('se detiene en cuanto termine'), 'el aviso de parada');
  r.hijo.kill('SIGHUP');
  const { codigo } = await r.cierre;
  assert.equal(codigo, 1, r.error);
  assert.equal(p.lineas().some((l) => l.startsWith('DESCARTA')), false);
  assert.match(r.error, /Se dejó de esperar \(SIGHUP\): se descartaron 0 espacios de prueba, pero la creación de la misión J-01 estaba en curso y no se pudo confirmar/);
});

test('A3: con la salida estándar cerrada (EPIPE) no hay traza, se descartan todos los espacios y sale con 1', async () => {
  const p = proyecto();
  const r = lanzar(p);
  r.hijo.stdout.destroy(); // quien lee la salida se fue antes de que haya enlaces que entregar
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null);
  assert.equal(codigo, 1, r.error);
  assert.equal(r.error, 'La salida estándar se cerró antes de terminar la sesión: se descartaron 2 espacios de prueba.\n');
  assert.doesNotMatch(r.error, /EPIPE|Error|\n\s+at /);
  const lineas = p.lineas();
  for (const id of ['J-01-1', 'J-02-2']) {
    assert.ok(lineas.includes(`CREAR ${id}`) && lineas.includes(`DESCARTAR ${id}`), lineas.join('\n'));
  }
});

// S9: quien lee la salida se va después de los enlaces y llega una señal: se descartan todos los espacios, se dice por qué
// en la salida de errores (como dice el doc) y se sale con 1.
for (const [senal, demora] of [['SIGTERM', 0], ['SIGINT', 300], ['SIGHUP', 0]]) {
  test(`S9: salida estándar cerrada después de los enlaces y luego ${senal} (${demora} ms después): se descartan todos, se avisa por stderr y sale con 1`, async () => {
    const p = proyecto();
    const r = lanzar(p);
    await esperar(() => r.salida.includes('Apretá Enter'), 'los enlaces');
    r.hijo.stdout.destroy();
    if (demora) await pausa(demora);
    r.hijo.kill(senal);
    const { codigo, senal: murio } = await r.cierre;
    assert.equal(murio, null);
    assert.equal(codigo, 1, r.error);
    assert.equal(r.error, 'La salida estándar se cerró antes de terminar la sesión: se descartaron 2 espacios de prueba.\n');
    const lineas = p.lineas();
    for (const id of ['J-01-1', 'J-02-2']) assert.ok(lineas.includes(`DESCARTAR ${id}`), lineas.join('\n'));
  });
}

test('máximo de la sesión: --max-horas vencido descarta todos los espacios, dice por qué y sale con 0', async () => {
  const p = proyecto();
  const r = lanzar(p, { args: ['--max-horas', '0.0003'] }); // 1,08 s
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null);
  assert.equal(codigo, 0, r.error);
  assert.match(r.salida, /La sesión se cierra sola a las 0\.0003 h \(--max-horas o CVDD_SESION_MAX_H\)\./);
  assert.match(r.salida, /Pasó el tiempo máximo de la sesión \(0\.0003 h\): se descartan los espacios de prueba\./);
  assert.match(r.salida, /Se descartaron 2 espacios de prueba\./);
  assert.equal(r.error, '');
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 2);
});

test('máximo de la sesión: CVDD_SESION_MAX_H vale igual y --max-horas manda sobre la variable', async () => {
  const p = proyecto();
  const r = lanzar(p, { stdin: 'ignore', extra: { CVDD_SESION_MAX_H: '0.0003' } });
  assert.equal((await r.cierre).codigo, 0, r.error);
  assert.match(r.salida, /Pasó el tiempo máximo de la sesión \(0\.0003 h\)/);
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 2);

  const q = proyecto();
  const s = lanzar(q, { stdin: 'ignore', args: ['--max-horas', '2'], extra: { CVDD_SESION_MAX_H: '0.0003' } });
  await esperar(() => s.salida.includes('Apretá Enter'), 'los enlaces');
  await pausa(1800);
  assert.equal(s.hijo.exitCode, null, 'la opción manda: la sesión sigue viva');
  assert.match(s.salida, /La sesión se cierra sola a las 2 h/);
  s.hijo.kill('SIGTERM');
  assert.equal((await s.cierre).codigo, 0, s.error);
});

test('máximo de la sesión: sin opción ni variable son 4 horas; solo vale un número de horas mayor que 0', () => {
  assert.equal(maxHorasSesion({ env: {} }), 4);
  assert.equal(maxHorasSesion({ env: { CVDD_SESION_MAX_H: '' } }), 4);
  assert.equal(maxHorasSesion({ env: { CVDD_SESION_MAX_H: ' 2.5 ' } }), 2.5);
  assert.equal(maxHorasSesion({ opcion: '0.5', env: { CVDD_SESION_MAX_H: '2' } }), 0.5);
  for (const malo of ['0', '-1', 'abc', '', ' ', '1e3', 'Infinity', 'NaN', '0x10', '597', '1,5', '2 h']) {
    assert.throws(() => maxHorasSesion({ opcion: malo, env: {} }), /--max-horas «.*» no es válido: tiene que ser un número de horas mayor que 0 y hasta 596 \(puede llevar decimales, por ejemplo 0\.5\)/, JSON.stringify(malo));
    if (malo.trim() !== '') assert.throws(() => maxHorasSesion({ env: { CVDD_SESION_MAX_H: malo } }), /CVDD_SESION_MAX_H «.*» no es válido: tiene que ser un número de horas mayor que 0 y hasta 596/, JSON.stringify(malo));
  }
});

test('máximo de la sesión: un valor inválido es un error de uso (2) antes de crear nada; en preparar no existe', () => {
  const p = proyecto();
  const base = { ...p.env };
  for (const [args, extra, texto] of [
    [['sesion', p.raiz, '--max-horas', '0'], {}, /^--max-horas «0» no es válido/],
    [['sesion', p.raiz, '--max-horas', 'abc'], {}, /^--max-horas «abc» no es válido/],
    [['sesion', p.raiz, '--max-horas'], {}, /^Uso:/],
    [['sesion', p.raiz], { CVDD_SESION_MAX_H: '-3' }, /^CVDD_SESION_MAX_H «-3» no es válido/],
    [['preparar', p.raiz, '--max-horas', '1'], {}, /^Uso:/],
  ]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...base, ...extra }, encoding: 'utf8', input: '\n' });
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, texto);
    assert.match(r.stderr, /--max-horas H/, 'el uso explica la opción');
    assert.equal(r.stdout, '');
    assert.equal(p.lineas().length, 0, 'no se creó nada');
  }
});

// S9: cada creación tiene un tiempo máximo (120 s por defecto); pasado, se trata como una creación abandonada.
test('tiempo máximo de la creación: sin opción ni variable son 120 s; solo vale un número de segundos de 0.001 o más', () => {
  assert.equal(maxSegundosCrear({ env: {} }), 120);
  assert.equal(maxSegundosCrear({ env: { CVDD_CREAR_MAX_S: '' } }), 120);
  assert.equal(maxSegundosCrear({ env: { CVDD_CREAR_MAX_S: ' 30 ' } }), 30);
  assert.equal(maxSegundosCrear({ opcion: '0.5', env: { CVDD_CREAR_MAX_S: '2' } }), 0.5);
  assert.equal(maxSegundosCrear({ opcion: '0.001', env: {} }), 0.001, 'el mínimo vale');
  assert.equal(maxSegundosCrear({ env: { CVDD_CREAR_MAX_S: '.001' } }), 0.001);
  // Menos de 1 ms se redondearía a 0 ms (vencería al instante): se rechaza como cualquier valor inválido.
  for (const malo of ['0', '-1', '0.0001', '0.0009', '.0005', '0.00099', '0.000000001', 'abc', '', ' ', '1e3', 'Infinity', 'NaN', '0x10', '2147484', '1,5', '2 s']) {
    assert.throws(() => maxSegundosCrear({ opcion: malo, env: {} }), /--max-segundos-crear «.*» no es válido: tiene que ser un número de segundos de 0\.001 o más y hasta 2147483 \(puede llevar decimales, por ejemplo 0\.5\)/, JSON.stringify(malo));
    if (malo.trim() !== '') assert.throws(() => maxSegundosCrear({ env: { CVDD_CREAR_MAX_S: malo } }), /CVDD_CREAR_MAX_S «.*» no es válido: tiene que ser un número de segundos de 0\.001 o más y hasta 2147483/, JSON.stringify(malo));
  }
});

test('tiempo máximo de la creación: un valor inválido es un error de uso (2) antes de crear nada; en preparar no existe', () => {
  const p = proyecto();
  for (const [args, extra, texto] of [
    [['sesion', p.raiz, '--max-segundos-crear', '0'], {}, /^--max-segundos-crear «0» no es válido/],
    [['sesion', p.raiz, '--max-segundos-crear', 'abc'], {}, /^--max-segundos-crear «abc» no es válido/],
    [['sesion', p.raiz, '--max-segundos-crear', '-5'], {}, /^--max-segundos-crear «-5» no es válido/],
    [['sesion', p.raiz, '--max-segundos-crear', '0.0001'], {}, /^--max-segundos-crear «0\.0001» no es válido: tiene que ser un número de segundos de 0\.001 o más/],
    [['sesion', p.raiz], { CVDD_CREAR_MAX_S: '0.0004' }, /^CVDD_CREAR_MAX_S «0\.0004» no es válido: tiene que ser un número de segundos de 0\.001 o más/],
    [['sesion', p.raiz, '--max-segundos-crear'], {}, /^Uso:/],
    [['sesion', p.raiz], { CVDD_CREAR_MAX_S: '-3' }, /^CVDD_CREAR_MAX_S «-3» no es válido/],
    [['sesion', p.raiz], { CVDD_CREAR_MAX_S: 'abc' }, /^CVDD_CREAR_MAX_S «abc» no es válido/],
    [['preparar', p.raiz, '--max-segundos-crear', '1'], {}, /^Uso:/],
  ]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...p.env, ...extra }, encoding: 'utf8', input: '\n' });
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, texto);
    assert.match(r.stderr, /--max-segundos-crear S/, 'el uso explica la opción');
    assert.equal(r.stdout, '');
    assert.equal(p.lineas().length, 0, 'no se creó nada');
  }
});

for (const [descripcion, args, extra] of [
  ['--max-segundos-crear', ['--max-segundos-crear', '0.5'], {}],
  ['CVDD_CREAR_MAX_S', [], { CVDD_CREAR_MAX_S: '0.5' }],
]) {
  test(`tiempo máximo de la creación: con ${descripcion} un crear colgado se abandona solo: descarta lo creado, avisa y sale con 1`, async () => {
    const p = proyecto();
    const r = lanzar(p, { args, extra: { CVDD_SIEMBRA_COLGAR: 'J-02', CVDD_SIEMBRA_MS: '100', ...extra } });
    const t0 = Date.now();
    const { codigo, senal } = await r.cierre;
    assert.ok(Date.now() - t0 < 10_000, `tardó ${Date.now() - t0} ms`);
    assert.equal(senal, null);
    assert.equal(codigo, 1, r.error);
    assert.deepEqual(p.lineas().filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'DESCARTAR J-01-1'], p.lineas().join('\n'));
    assert.equal(r.error, 'La creación de la misión J-02 no respondió en 0.5 s: se descartó 1 espacio de prueba, pero puede haber quedado un espacio de prueba de esa misión sin descartar. Revisalo y borralo a mano en el entorno de pruebas.\n');
    assert.equal(r.salida.includes('http://'), false, 'no se entregó ningún enlace');
  });
}

test('tiempo máximo de la creación: una creación lenta que supera el máximo se abandona; una que no lo supera no se toca', async () => {
  const p = proyecto();
  const lenta = lanzar(p, { args: ['--max-segundos-crear', '0.2'], extra: { CVDD_SIEMBRA_MS: '5000' } });
  const { codigo } = await lenta.cierre;
  assert.equal(codigo, 1, lenta.error);
  assert.match(lenta.error, /^La creación de la misión J-01 no respondió en 0\.2 s: se descartaron 0 espacios de prueba, pero puede haber quedado un espacio de prueba de esa misión sin descartar\./);
  assert.equal(p.lineas().some((l) => l.startsWith('DESCARTAR')), false);

  const q = proyecto();
  const bien = lanzar(q, { args: ['--max-segundos-crear', '5'] });
  await esperar(() => bien.salida.includes('Apretá Enter'), 'los enlaces');
  bien.hijo.kill('SIGTERM');
  assert.equal((await bien.cierre).codigo, 0, bien.error);
});

// T2e (1): una creación abandonada o vencida que vuelve tarde mientras se descartan los demás espacios también se
// descarta: el aviso lo dice y ya no manda a revisar a mano.
test('T2e: SIGTERM con la creación en curso que vuelve durante el descarte: se descarta también y el aviso no pide revisar a mano', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_MS: '900', CVDD_DESCARTE_MS: '1500' } });
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  r.hijo.kill('SIGTERM');
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null);
  assert.equal(codigo, 1, r.error);
  const lineas = p.lineas();
  assert.deepEqual(lineas.filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'CREAR J-02-2', 'DESCARTAR J-01-1', 'DESCARTAR J-02-2'], lineas.join('\n'));
  assert.equal(r.error, 'Se dejó de esperar (SIGTERM): se descartaron 2 espacios de prueba, incluido el de la misión J-02: su creación estaba en curso, volvió tarde y también se descartó. No hay nada que revisar a mano.\n');
  assert.equal(r.error.includes('Revisalo'), false);
  assert.equal(r.salida.includes('http://'), false, 'no se entregó ningún enlace');
});

test('T2e: una creación vencida por el tiempo máximo que vuelve durante el descarte se descarta y el aviso no pide revisar a mano', async () => {
  const p = proyecto();
  const r = lanzar(p, { args: ['--max-segundos-crear', '0.4'], extra: { CVDD_SIEMBRA_MS: '100', CVDD_SIEMBRA_LENTA: 'J-02=900', CVDD_DESCARTE_MS: '1200' } });
  const { codigo, senal } = await r.cierre;
  assert.equal(senal, null);
  assert.equal(codigo, 1, r.error);
  assert.deepEqual(p.lineas().filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'CREAR J-02-2', 'DESCARTAR J-01-1', 'DESCARTAR J-02-2'], p.lineas().join('\n'));
  assert.equal(r.error, 'La creación de la misión J-02 no respondió en 0.4 s: se descartaron 2 espacios de prueba, incluido el de esa misión: su creación volvió tarde y también se descartó. No hay nada que revisar a mano.\n');
});

test('T2e: si la creación no vuelve antes de que termine el descarte, el aviso sigue pidiendo revisar a mano', async () => {
  const p = proyecto();
  // J-02 tardaría 3000 ms: el descarte de J-01 (sin demora) termina mucho antes y el proceso sale sin que vuelva.
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_MS: '100', CVDD_SIEMBRA_LENTA: 'J-02=3000' } });
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  r.hijo.kill('SIGTERM');
  assert.equal((await r.cierre).codigo, 1, r.error);
  assert.equal(r.error, 'Se dejó de esperar (SIGTERM): se descartó 1 espacio de prueba, pero la creación de la misión J-02 estaba en curso y no se pudo confirmar: puede haber quedado un espacio de prueba sin descartar. Revisalo y borralo a mano en el entorno de pruebas.\n');
});

// T2e (4): `docker stop` y parecidos: una SIGTERM y, a los 2 s, SIGKILL. A los 100, 500 y 900 ms (con una creación de
// 600 ms por espacio: durante la primera creación, justo antes de terminarla y con la segunda en curso), el proceso
// sale solo antes del SIGKILL y todo lo que se creó está descartado.
for (const demora of [100, 500, 900]) {
  test(`T2e: estilo docker stop (SIGTERM a los ${demora} ms, SIGKILL a los 2 s): sale solo con 1 y no deja espacios creados sin descartar`, async () => {
    const p = proyecto();
    const r = lanzar(p);
    await pausa(demora);
    r.hijo.kill('SIGTERM');
    const kill = setTimeout(() => r.hijo.kill('SIGKILL'), 2000);
    const t0 = Date.now();
    const { codigo, senal } = await r.cierre;
    clearTimeout(kill);
    const lineas = p.lineas();
    const contexto = `salió a los ${Date.now() - t0} ms tras SIGTERM (exit ${codigo}, señal ${senal}):\n${lineas.join('\n')}\n${r.error}`;
    assert.equal(senal, null, contexto);
    assert.ok(Date.now() - t0 < 1900, contexto);
    assert.equal(codigo, 1, contexto);
    const creados = lineas.filter((l) => l.startsWith('CREAR ')).map((l) => l.slice(6));
    const descartados = lineas.filter((l) => l.startsWith('DESCARTAR ')).map((l) => l.slice(10));
    assert.deepEqual([...descartados].sort(), [...creados].sort(), contexto);
    assert.equal(r.salida.includes('http://'), false, contexto);
  });
}

// Barrido de tiempos: una señal en cualquier momento (antes de que el proceso las atienda, a mitad de la siembra, con la
// sesión abierta) no deja ningún espacio sin descartar. Alterna la entrada entre un pipe y /dev/null.
for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  test(`barrido: ${senal} entre 100 y 1500 ms con la siembra de 500 ms por espacio: todo CREAR tiene su DESCARTAR`, async () => {
    const demoras = [100, 250, 400, 550, 700, 850, 1000, 1150, 1300, 1500];
    await Promise.all(demoras.map(async (demora, i) => {
      const p = proyecto();
      const r = lanzar(p, { stdin: i % 2 ? 'ignore' : 'pipe', extra: { CVDD_SIEMBRA_MS: '500' } });
      await pausa(demora);
      r.hijo.kill(senal);
      const { codigo, senal: murio } = await r.cierre;
      const lineas = p.lineas();
      const contexto = `${senal} a los ${demora} ms (exit ${codigo}, señal ${murio}):\n${lineas.join('\n')}\n${r.error}`;
      const creados = lineas.filter((l) => l.startsWith('CREAR ')).map((l) => l.slice(6));
      const descartados = lineas.filter((l) => l.startsWith('DESCARTAR ')).map((l) => l.slice(10));
      assert.deepEqual([...descartados].sort(), [...creados].sort(), contexto);
      if (murio) {
        // Solo puede morir por la señal antes de que el proceso la atienda: todavía no había creado nada.
        assert.equal(lineas.length, 0, contexto);
      } else {
        assert.ok(codigo === 0 || codigo === 1, contexto);
        // Todo lo que empezó a crearse terminó o se descartó. SIGTERM y SIGHUP no esperan a la creación en curso: a lo
        // sumo una sin confirmar (que se avisa); con SIGINT no queda ninguna creación sin cerrar.
        const sinCerrar = lineas.filter((l) => l.startsWith('CREANDO ')).length - creados.length;
        assert.ok(sinCerrar === 0 || (senal !== 'SIGINT' && sinCerrar === 1), contexto);
        if (sinCerrar) assert.match(r.error, /^Se dejó de esperar \(SIG(TERM|HUP)\): .*estaba en curso y no se pudo confirmar/, contexto);
      }
    }));
  });
}

for (const senal of ['SIGHUP', 'SIGTERM', 'SIGINT']) {
  test(`D2: ${senal} con la sesión abierta descarta todos los espacios y sale con 0`, async () => {
    const p = proyecto();
    const r = lanzar(p);
    await esperar(() => r.salida.includes('Apretá Enter'), 'los enlaces');
    assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR')).length, 0);
    r.hijo.kill(senal);
    const { codigo, senal: murio } = await r.cierre;
    assert.equal(murio, null);
    assert.equal(codigo, 0, r.error);
    const lineas = p.lineas();
    assert.ok(lineas.includes('DESCARTAR J-01-1') && lineas.includes('DESCARTAR J-02-2'), lineas.join('\n'));
    assert.match(r.salida, /Se descartaron 2 espacios de prueba\./);
  });
}

test('D2: con la entrada cerrada (/dev/null) los enlaces siguen vivos hasta que llega una señal', async () => {
  const p = proyecto();
  const r = lanzar(p, { stdin: 'ignore' });
  await esperar(() => r.salida.includes('Apretá Enter'), 'los enlaces');
  assert.match(r.salida, /La entrada no es una terminal: cerrarla no termina la sesión; terminala con SIGINT, SIGTERM o SIGHUP\./);
  await pausa(1500);
  assert.equal(r.hijo.exitCode, null, 'la sesión sigue viva');
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR')).length, 0, 'nada se descartó');
  r.hijo.kill('SIGTERM');
  assert.equal((await r.cierre).codigo, 0, r.error);
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 2);
});

test('D2: cerrar una entrada que es un pipe tampoco termina la sesión, pero escribir una línea (Enter) sí', async () => {
  const p = proyecto();
  const r = lanzar(p);
  await esperar(() => r.salida.includes('Apretá Enter'), 'los enlaces');
  r.hijo.stdin.end();
  await pausa(1200);
  assert.equal(r.hijo.exitCode, null);
  assert.equal(p.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 0);
  r.hijo.kill('SIGHUP');
  assert.equal((await r.cierre).codigo, 0, r.error);

  const q = proyecto();
  const s = lanzar(q);
  await esperar(() => s.salida.includes('Apretá Enter'), 'los enlaces');
  s.hijo.stdin.write('\n');
  assert.equal((await s.cierre).codigo, 0, s.error);
  assert.equal(q.lineas().filter((l) => l.startsWith('DESCARTAR ')).length, 2);
  assert.equal(existsSync(q.log), true);
});

// Review review-4ec753b61790453c (R4): «No hay nada que revisar a mano» solo si ningún otro descarte falló.
test('S9: la creación tardía se descarta pero falla el descarte de otro espacio: no dice que no hay nada que revisar', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_MS: '100', CVDD_SIEMBRA_LENTA: 'J-02=900', CVDD_DESCARTE_MS: '1500', CVDD_DESCARTE_FALLA: 'J-01' } });
  await esperar(() => p.lineas().includes('CREANDO J-02'), 'J-02 en curso');
  await pausa(100);
  r.hijo.kill('SIGTERM');
  const { codigo } = await r.cierre;
  assert.equal(codigo, 1, r.error);
  const l = p.lineas();
  assert.ok(l.includes('DESCARTAR J-02-2') && l.includes('FALLO DESCARTAR J-01-1'), l.join('\n'));
  assert.doesNotMatch(r.error, /No hay nada que revisar a mano/);
  assert.match(r.error, /no se pudo descartar 1 espacio de prueba \(J-01-1\): revisalo y borralo a mano en el entorno de pruebas/);
});
