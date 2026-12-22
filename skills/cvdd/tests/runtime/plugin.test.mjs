// Plugin de Vite `cvdd()` (docs/cvdd.md §7.3): constante de compilación, módulo virtual con los journeys, importación
// dinámica detrás de la constante y rechazo de `validacion` en producción.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cvdd, MODOS_CVDD, leerModo } from '../../scripts/vite/index.mjs';
import { compilar, escribir, jsEmitido, limpiar, proyectoMinimo, reemplazar } from './helpers.mjs';

afterEach(limpiar);

const BUILD = { CVDD_BUILD: 'build-1', CVDD_MODO: undefined, CVDD_URL_PRODUCCION: undefined, CVDD_ENTORNO: undefined };

test('los modos son off, ayuda y validacion; sin CVDD_MODO es off', () => {
  assert.deepEqual(MODOS_CVDD, ['off', 'ayuda', 'validacion']);
  assert.equal(leerModo({}, undefined), 'off');
  assert.equal(leerModo({ CVDD_MODO: '' }, undefined), 'off');
  assert.equal(leerModo({ CVDD_MODO: ' ayuda ' }, undefined), 'ayuda');
  assert.equal(leerModo({ CVDD_MODO: 'ayuda' }, 'validacion'), 'validacion');
});

test('un CVDD_MODO desconocido es un error que nombra los tres válidos', () => {
  assert.throws(() => leerModo({ CVDD_MODO: 'on' }, undefined), /CVDD_MODO «on» no existe.*off, ayuda o validacion/);
  assert.throws(() => leerModo({}, 'VALIDACION'), /off, ayuda o validacion/);
});

test('config define la constante de compilación __CVDD_MODO__ con el modo', () => {
  for (const modo of MODOS_CVDD) {
    const p = cvdd({ raiz: proyectoMinimo(), modo, env: BUILD });
    const c = p.config({}, { command: 'build', mode: 'staging' });
    assert.deepEqual(c.define, { __CVDD_MODO__: JSON.stringify(modo) });
  }
});

test('validacion en producción: el build falla antes de emitir nada, con el motivo y qué hacer', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: 'production' }),
    (e) => {
      assert.match(e.message, /CVDD_MODO=validacion no se puede compilar para producción \(mode «production»\)/);
      assert.match(e.message, /--mode staging/);
      assert.match(e.message, /No se generó nada/);
      return true;
    },
  );
  assert.equal(existsSync(join(dir, 'salida')), false);
});

test('validacion en staging compila', async () => {
  const dir = proyectoMinimo();
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: 'staging' });
  assert.equal(existsSync(join(salida, 'index.html')), true);
});

test('ayuda y off compilan también en producción', async () => {
  for (const modo of ['ayuda', 'off']) {
    const dir = proyectoMinimo();
    const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo, env: BUILD })], mode: 'production' });
    assert.equal(existsSync(join(salida, 'index.html')), true, modo);
  }
});

test('CVDD_MODO=validacion del entorno se lee igual que la opción', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, env: { ...BUILD, CVDD_MODO: 'validacion' } })], mode: 'production' }),
    /CVDD_MODO=validacion no se puede compilar para producción/,
  );
  assert.equal(existsSync(join(dir, 'salida')), false);
});

test('el proyecto puede declarar qué es producción: esProduccion manda sobre mode', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD, esProduccion: ({ mode }) => mode === 'staging' })], mode: 'staging' }),
    /CVDD_MODO=validacion no se puede compilar para producción \(mode «staging»\)/,
  );
  // y con esa declaración, «production» ya no lo es
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD, esProduccion: ({ mode }) => mode === 'staging' })], mode: 'production' });
  assert.equal(existsSync(join(salida, 'index.html')), true);
});

test('la URL del entorno de misión no puede ser la de producción (misma guarda que la siembra)', async () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', 'produccion: https://app.example.com\nentorno_mision: https://app.example.com/\nroles:');
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: 'staging' }),
    /CVDD no se ejecuta contra producción \(https:\/\/app\.example\.com\/\)\. No se creó nada\./,
  );
  assert.equal(existsSync(join(dir, 'salida')), false);
});

test('la URL de producción puede venir de CVDD_URL_PRODUCCION y el entorno de CVDD_ENTORNO', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: { ...BUILD, CVDD_URL_PRODUCCION: 'https://app.example.com', CVDD_ENTORNO: 'https://app.example.com:8443' } })], mode: 'staging' }),
    /CVDD no se ejecuta contra producción/,
  );
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: { ...BUILD, CVDD_URL_PRODUCCION: 'https://app.example.com', CVDD_ENTORNO: 'https://staging.example.com' } })], mode: 'staging' });
  assert.equal(existsSync(join(salida, 'index.html')), true);
});

test('con un entorno que no es local y sin ninguna URL de producción declarada, validacion falla cerrado', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: { ...BUILD, CVDD_ENTORNO: 'https://staging.example.com' } })], mode: 'staging' }),
    /no se puede descartar que https:\/\/staging\.example\.com sea producción/,
  );
});

test('ayuda no mira el entorno de misión: solo validacion lo comprueba', async () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', 'produccion: https://app.example.com\nentorno_mision: https://app.example.com/\nroles:');
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'ayuda', env: BUILD })], mode: 'production' });
  assert.equal(existsSync(join(salida, 'index.html')), true);
});

test('un journey inválido corta el build de ayuda y de validacion, y no el de off', async () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', '    evento: click\n', '    evento: tocar\n');
  for (const modo of ['ayuda', 'validacion']) {
    await assert.rejects(
      compilar(dir, { plugins: [cvdd({ raiz: dir, modo, env: BUILD })], mode: 'staging' }),
      /CVDD: los journeys no son válidos[\s\S]*J-01\.yaml: paso 1: evento «tocar» inválido/,
      modo,
    );
    assert.equal(existsSync(join(dir, 'salida')), false, modo);
  }
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'off', env: BUILD })], mode: 'production' });
  assert.equal(existsSync(join(salida, 'index.html')), true);
});

test('módulo virtual: en validacion trae los journeys con misión y el build; en ayuda solo la guía', () => {
  const dir = proyectoMinimo();
  const virtual = (modo) => {
    const p = cvdd({ raiz: dir, modo, env: BUILD });
    p.config({}, { command: 'build', mode: 'staging' });
    const id = p.resolveId('virtual:cvdd');
    assert.equal(id, '\0virtual:cvdd');
    return p.load(id);
  };
  const v = virtual('validacion');
  assert.match(v, /export const modo = "validacion";/);
  assert.match(v, /export const build = "build-1";/);
  assert.match(v, /"huella"/);
  assert.match(v, /"comprobacion"/);
  assert.match(v, /iniciarMision/);
  const a = virtual('ayuda');
  assert.match(a, /export const modo = "ayuda";/);
  assert.equal(a.includes('comprobacion'), false);
  assert.equal(a.includes('iniciarMision'), false);
  assert.match(a, /iniciarTour/);
});

test('módulo virtual: con off es un módulo vacío que no importa nada de CVDD', () => {
  const dir = proyectoMinimo();
  const p = cvdd({ raiz: dir, modo: 'off', env: BUILD });
  p.config({}, { command: 'build', mode: 'production' });
  assert.equal(p.load(p.resolveId('virtual:cvdd')), 'export {};\n');
});

test('el JS de journeys no puede cerrar el módulo con texto del journey (</script>, comillas, U+2028)', () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'dice: "Tocá «Nuevo pedido» para empezar."', 'dice: "Tocá \\"</script>\\u2028 `${x}` para empezar."');
  const p = cvdd({ raiz: dir, modo: 'validacion', env: BUILD });
  p.config({}, { command: 'build', mode: 'staging' });
  const v = p.load('\0virtual:cvdd');
  assert.doesNotThrow(() => new Function(v.replace(/^import .*$/gm, '').replace(/^export /gm, '').replace(/^arrancar\(.*$/gm, '')));
  assert.equal(v.includes('\u2028'), false);
});

test('off no deja nada de CVDD en el JS; ayuda deja la guía sin la misión; validacion deja las dos', async () => {
  const salidas = {};
  for (const modo of MODOS_CVDD) {
    const dir = proyectoMinimo();
    salidas[modo] = jsEmitido(await compilar(dir, { plugins: [cvdd({ raiz: dir, modo, env: BUILD })], mode: 'staging' }));
  }
  assert.equal(/driver|cvdd|Paso \d|aprobada/i.test(salidas.off), false, 'off: sin rastros');
  assert.match(salidas.ayuda, /driver-popover/);
  assert.match(salidas.ayuda, /Nuevo pedido/);
  assert.equal(/No es lo que quiero/.test(salidas.ayuda), false, 'ayuda: sin la misión');
  assert.equal(salidas.ayuda.includes('comprobacion'), false, 'ayuda: sin comprobaciones');
  assert.match(salidas.validacion, /driver-popover/);
  assert.match(salidas.validacion, /No es lo que quiero/);
  assert.match(salidas.validacion, /comprobacion/);
});

test('validacion deja junto al build un cvdd/misiones.json con el build y la huella de cada misión; off y ayuda no emiten nada más', async () => {
  const dir = proyectoMinimo();
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: 'staging' });
  const m = JSON.parse(readFileSync(join(salida, 'cvdd', 'misiones.json'), 'utf8'));
  assert.equal(m.cvdd, 1);
  assert.equal(m.build, 'build-1');
  assert.equal(m.modo, 'validacion');
  assert.deepEqual(m.journeys.map((j) => j.id), ['J-01']);
  assert.match(m.journeys[0].huella, /^[0-9a-f]{16}$/);
  for (const modo of ['off', 'ayuda']) {
    const d = proyectoMinimo();
    const s = await compilar(d, { plugins: [cvdd({ raiz: d, modo, env: BUILD })], mode: 'staging' });
    assert.equal(existsSync(join(s, 'cvdd')), false, modo);
  }
});

test('sin ningún journey con misión, validacion avisa pero compila', async () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'datos_origen:', 'modos: [test]\ndatos_origen:');
  const avisos = [];
  const p = cvdd({ raiz: dir, modo: 'validacion', env: BUILD });
  p.config({}, { command: 'build', mode: 'staging' });
  p.configResolved({ logger: { warn: (m) => avisos.push(m) } });
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /ningún journey con modo «mision» ni «ayuda»/);
});
