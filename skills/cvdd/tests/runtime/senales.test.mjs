// `mision.mjs sesion` y las señales (docs/cvdd.md §7.2, §11.1): los espacios de prueba se descartan con Ctrl+C
// (SIGINT), SIGTERM o SIGHUP en cualquier momento —también mientras se siembra— y cerrar la entrada no termina la
// sesión cuando no es una terminal. Se corre el CLI de verdad con un adaptador lento que deja registro.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { construirBundle } from '../../scripts/bundle/bundle.mjs';
import { maxHorasSesion } from '../../scripts/mision.mjs';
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
  const { bundle } = construirBundle(raiz, { modo: 'validacion', build: BUILD });
  for (const j of bundle.journeys) registrarCorrida({ dir: corridas, journey: j.id, huella: j.huella, build: BUILD, resultado: 'passed' });
  const log = join(carpetaTemporal(), 'siembra.log');
  writeFileSync(log, '');
  const env = { ...process.env, CVDD_BUILD: BUILD, CVDD_CORRIDAS: corridas, CVDD_ENTORNO: 'http://127.0.0.1:9', CVDD_SIEMBRA: SIEMBRA, CVDD_LOG_SIEMBRA: log, CVDD_URL_PRODUCCION: '' };
  return { raiz, env, log, lineas: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

// Lo que se dice al recibir la primera señal mientras se siembra.
const avisoParada = (senal) => `Recibí ${senal}: la siembra se detiene en cuanto termine la creación en curso y se descartan los espacios ya creados. Si esa creación no termina, mandá otra señal (Ctrl+C) para dejar de esperar.\n`;

function lanzar(p, { stdin = 'pipe', extra = {}, args = [] } = {}) {
  const hijo = spawn(process.execPath, [CLI, 'sesion', p.raiz, ...args], { env: { ...p.env, ...extra }, stdio: [stdin, 'pipe', 'pipe'] });
  hijos.push(hijo);
  const r = { hijo, salida: '', error: '' };
  hijo.stdout.on('data', (d) => { r.salida += d; });
  hijo.stderr.on('data', (d) => { r.error += d; });
  r.cierre = new Promise((ok) => hijo.on('close', (codigo, senal) => ok({ codigo, senal })));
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

test('D2: una señal con el primer espacio todavía en curso lo descarta cuando vuelve', async () => {
  const p = proyecto();
  const r = lanzar(p);
  await esperar(() => p.lineas().includes('CREANDO J-01'), 'J-01 en curso');
  r.hijo.kill('SIGTERM');
  const { codigo } = await r.cierre;
  assert.equal(codigo, 1, r.error);
  assert.deepEqual(p.lineas().filter((l) => /^(CREAR|DESCARTAR) /.test(l)), ['CREAR J-01-1', 'DESCARTAR J-01-1']);
  assert.equal(r.error, `${avisoParada('SIGTERM')}Interrumpido (SIGTERM) antes de entregar los enlaces: se descartó 1 espacio de prueba.\n`);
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

test('hung crear: colgado el primer espacio, la segunda señal sale con 1 sin nada que descartar', async () => {
  const p = proyecto();
  const r = lanzar(p, { extra: { CVDD_SIEMBRA_COLGAR: 'J-01' } });
  await esperar(() => p.lineas().includes('CREANDO J-01'), 'J-01 colgado');
  r.hijo.kill('SIGHUP');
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
        // Todo lo que empezó a crearse terminó o se descartó: no queda ninguna creación sin cerrar.
        assert.equal(lineas.filter((l) => l.startsWith('CREANDO ')).length, creados.length, contexto);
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
