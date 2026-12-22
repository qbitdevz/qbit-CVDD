// Plugin de Vite `cvdd()` (docs/cvdd.md §7.3): constante de compilación, módulo virtual con los journeys, importación
// dinámica detrás de la constante y rechazo de `validacion` en producción.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cvdd, MODOS_CVDD, leerModo } from '../../scripts/vite/index.mjs';
import { leerEntornosValidacion, pareceProduccion } from '../../scripts/lib/journey.mjs';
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

// Una carpeta de salida con SENTINEL que tiene que seguir intacta, y nada más: ni un archivo emitido ni la carpeta vaciada.
const intacta = (dir) => {
  const salida = join(dir, 'salida');
  assert.equal(existsSync(join(salida, 'SENTINEL')), true, 'el SENTINEL sigue ahí');
  assert.deepEqual(readdirSync(salida), ['SENTINEL'], 'no se emitió nada');
};

test('esProduccion puede sumar un rechazo: un mode permitido que el proyecto declara producción no compila', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD, esProduccion: ({ mode }) => mode === 'staging' })], mode: 'staging', centinela: true }),
    /CVDD_MODO=validacion no se puede compilar para producción \(mode «staging»\)/,
  );
  intacta(dir);
});

test('esProduccion no puede levantar el rechazo de un nombre que no es de la lista: «production» no es de validación aunque el proyecto diga que no es producción', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD, esProduccion: () => false })], mode: 'production', centinela: true }),
    /CVDD_MODO=validacion no se puede compilar para producción \(mode «production»\)/,
  );
  intacta(dir);
});

test('D4: si esProduccion no devuelve true o false, el build de validacion falla y no genera nada', async () => {
  for (const valor of [undefined, null, 'si', 0, 1, {}]) {
    const dir = proyectoMinimo();
    await assert.rejects(
      compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD, esProduccion: () => valor })], mode: 'staging', centinela: true }),
      (e) => {
        assert.equal(e.message, `CVDD_MODO=validacion: «esProduccion» tiene que devolver true o false y devolvió «${String(valor)}»; sin saberlo no se compila. No se generó nada.`);
        return true;
      },
      String(valor),
    );
    intacta(dir);
  }
});

test('esProduccion que devuelve algo raro no corta ayuda ni off (solo validacion se restringe)', async () => {
  for (const modo of ['ayuda', 'off']) {
    const dir = proyectoMinimo();
    const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo, env: BUILD, esProduccion: () => undefined })], mode: 'production' });
    assert.equal(existsSync(join(salida, 'index.html')), true, modo);
  }
});

test('D3: validacion solo compila para un entorno de la lista (staging, development, test, qa, preview), sin importar mayúsculas ni espacios', async () => {
  for (const mode of ['staging', 'development', 'test', 'qa', 'preview', 'Staging', 'QA']) {
    const dir = proyectoMinimo();
    const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode });
    assert.equal(existsSync(join(salida, 'cvdd', 'misiones.json')), true, mode);
  }
});

test('D3: prod, produccion, Production, prd, live, production-eu y cualquier nombre que no está en la lista se rechazan antes de emitir nada', async () => {
  for (const mode of ['prod', 'produccion', 'producción', 'Production', 'PRD', 'live', 'production-eu', 'pre-prod', 'prod-eu', 'live-eu', 'prod_us', 'PRODUCTION_EU', 'produccio\u0301n']) {
    const dir = proyectoMinimo();
    await assert.rejects(
      compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode, centinela: true }),
      (e) => {
        assert.match(e.message, new RegExp(`CVDD_MODO=validacion no se puede compilar para producción \\(mode «${mode}»\\): las misiones son para staging\\.`));
        assert.match(e.message, /--mode staging/);
        assert.match(e.message, /No se generó nada\./);
        return true;
      },
      mode,
    );
    intacta(dir);
  }
  for (const mode of ['beta', 'uat', 'staging2']) {
    const dir = proyectoMinimo();
    await assert.rejects(
      compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode, centinela: true }),
      (e) => {
        assert.equal(e.message, `CVDD_MODO=validacion: mode «${mode}» no es un entorno donde se permita validacion (se permite: staging, development, test, qa, preview). Si es un entorno de pruebas, agregalo en «entornos_validacion» de cvdd.yaml. No se generó nada.`);
        return true;
      },
      mode,
    );
    intacta(dir);
  }
});

test('un mode vacío o de espacios (config llamada a mano) se rechaza igual: sin saber para qué es el build no se compila', () => {
  for (const mode of ['', '  ', undefined]) {
    const p = cvdd({ raiz: proyectoMinimo(), modo: 'validacion', env: BUILD });
    assert.throws(() => p.config({}, { command: 'build', mode }), /falta decir para qué entorno es el build \(vite build --mode staging\)/, String(mode));
  }
});

test('validacion sin id de build (sin CVDD_BUILD y fuera de git) corta antes de emitir; un CVDD_BUILD inválido también; ayuda compila', async () => {
  const dir = proyectoMinimo();
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: {} })], mode: 'staging', centinela: true }),
    (e) => {
      assert.equal(e.message, 'CVDD_MODO=validacion: no se sabe cuál es el build (definí CVDD_BUILD, por ejemplo con el commit, o compilá dentro de un repositorio git con un commit): las misiones se ofrecen solo sobre un build identificado. No se generó nada.');
      return true;
    },
  );
  intacta(dir);
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: { CVDD_BUILD: 'a b' } })], mode: 'staging', centinela: true }),
    /CVDD_BUILD «a b» no es un id de build válido/,
  );
  intacta(dir);
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'ayuda', env: {} })], mode: 'staging' });
  assert.equal(existsSync(join(salida, 'index.html')), true);
});

test('ayuda y off compilan en cualquier mode, también con nombres de producción', async () => {
  for (const modo of ['ayuda', 'off']) {
    for (const mode of ['prod', 'Production', 'live']) {
      const dir = proyectoMinimo();
      const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo, env: BUILD })], mode });
      assert.equal(existsSync(join(salida, 'index.html')), true, `${modo} ${mode}`);
    }
  }
});

test('entornos_validacion de cvdd.yaml reemplaza la lista: un entorno propio compila y staging deja de valer', async () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', 'entornos_validacion: [UAT,  preprod ]\nroles:');
  for (const mode of ['uat', ' UAT', 'preprod']) {
    const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: mode.trim() });
    assert.equal(existsSync(join(salida, 'cvdd', 'misiones.json')), true, mode);
  }
  await assert.rejects(
    compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: 'staging', centinela: true }),
    /mode «staging» no es un entorno donde se permita validacion \(se permite: uat, preprod\)/,
  );
});

test('entornos_validacion no puede incluir producción ni ser otra cosa que una lista de nombres: el build falla', async () => {
  for (const [valor, motivo] of [
    ['[staging, production]', /no puede incluir producción \(«production»\)/],
    ['[live]', /no puede incluir producción \(«live»\)/],
    ['staging', /tiene que ser una lista de nombres de entorno/],
    ['[]', /tiene que ser una lista de nombres de entorno/],
    ['[1, 2]', /tiene que ser una lista de nombres de entorno/],
  ]) {
    const dir = proyectoMinimo();
    reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', `entornos_validacion: ${valor}\nroles:`);
    await assert.rejects(
      compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: 'staging', centinela: true }),
      (e) => {
        assert.match(e.message, /cvdd\.yaml: «entornos_validacion»/);
        assert.match(e.message, motivo);
        assert.match(e.message, /No se generó nada\./);
        return true;
      },
      valor,
    );
    intacta(dir);
  }
});

// S9: nombres de producción con un número pegado, ancho completo o caracteres de ancho cero. Se normaliza con NFKC, se
// quitan los de ancho cero y se corta también entre letra y número; una palabra de producción pegada a otra palabra
// (`prodeu`, `liveeu`) no se detecta (no se puede cortar sin falsos positivos como `product`).
test('S9: pareceProduccion detecta nombres con número pegado, ancho completo y ancho cero', () => {
  const produccion = [
    'prod1', 'live2', 'prd1', 'production2', 'eu-production1', 'produccion1', 'producción1', 'produccio\u0301n2', '1prod', 'eu1prod2',
    '\uff50\uff52\uff4f\uff44', '\uff30\uff32\uff2f\uff24\uff11', 'pr\u200bod', 'pr\u200cod', 'pr\u200dod', 'pr\u2060od', 'pr\ufeffod', 'li\u200bve-eu', '\u200bprod',
  ];
  for (const valor of produccion) {
    assert.equal(pareceProduccion(valor), true, JSON.stringify(valor));
    assert.match(leerEntornosValidacion([valor]).problema, /no puede incluir producción/, JSON.stringify(valor));
  }
  const pruebas = ['preprod', 'uat', 'qa-2', 'delivery', 'olive', 'product', 'prodeu', 'liveeu', 'producto', 'uat1', 'staging-2'];
  for (const valor of pruebas) {
    assert.equal(pareceProduccion(valor), false, valor);
    assert.deepEqual(leerEntornosValidacion([valor]), { lista: [valor] }, valor);
  }
});

test('S9: el build rechaza validacion para prod1, live2, prd1, production2, ｐｒｏｄ y pr\u200bod', async () => {
  for (const mode of ['prod1', 'live2', 'prd1', 'production2', 'eu-production1', '\uff50\uff52\uff4f\uff44', 'pr\u200bod']) {
    const dir = proyectoMinimo();
    await assert.rejects(
      compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode, centinela: true }),
      /CVDD_MODO=validacion no se puede compilar para producción/,
      JSON.stringify(mode),
    );
    intacta(dir);
  }
});

// A1: la lista de cvdd.yaml usa la misma regla de nombres de producción que el build (journey.mjs, una sola definición).
const NOMBRES_DE_PRODUCCION = ['production-eu', 'prod-eu', 'live-eu', 'prod_us', 'PRODUCTION_EU', 'produccio\u0301n', 'producci\u00f3n', ' Prod-EU ', 'PRD.us'];

test('A1: entornos_validacion rechaza todo nombre que parece producción, sin importar mayúsculas ni NFC/NFD, y el build no toca la salida', async () => {
  for (const valor of NOMBRES_DE_PRODUCCION) {
    for (const lista of [`[${JSON.stringify(valor)}]`, `[staging, ${JSON.stringify(valor)}]`]) {
      const dir = proyectoMinimo();
      reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', `entornos_validacion: ${lista}\nroles:`);
      await assert.rejects(
        compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode: 'staging', centinela: true }),
        (e) => {
          assert.match(e.message, /cvdd\.yaml: «entornos_validacion» no puede incluir producción \(«/);
          assert.ok(e.message.includes(`(«${valor.trim().normalize('NFC').toLowerCase()}»)`), e.message);
          assert.match(e.message, /No se generó nada\./);
          return true;
        },
        lista,
      );
      intacta(dir);
    }
  }
});

test('A1: entornos_validacion sigue aceptando nombres de pruebas que no contienen un nombre de producción como palabra', async () => {
  const dir = proyectoMinimo();
  reemplazar(dir, 'cvdd/cvdd.yaml', 'roles:', 'entornos_validacion: [uat-eu, preprod, producto, Qa_2]\nroles:');
  for (const mode of ['uat-eu', 'preprod', 'producto', 'qa_2']) {
    const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode });
    assert.equal(existsSync(join(salida, 'cvdd', 'misiones.json')), true, mode);
  }
});

test('A1: una sola regla de nombres de producción: la de la lista de cvdd.yaml y la del build dicen lo mismo', () => {
  for (const valor of NOMBRES_DE_PRODUCCION) {
    assert.equal(pareceProduccion(valor), true, valor);
    assert.match(leerEntornosValidacion([valor]).problema, /no puede incluir producción/, valor);
  }
  for (const valor of ['staging', 'uat', 'preprod', 'producto', 'product-1', 'alive', 'lived', 'qa']) {
    assert.equal(pareceProduccion(valor), false, valor);
    assert.deepEqual(leerEntornosValidacion([valor]), { lista: [valor] }, valor);
  }
  // NFC y NFD de la misma palabra son el mismo nombre.
  assert.deepEqual(leerEntornosValidacion(['Caf\u00e9', 'cafe\u0301']).lista, ['caf\u00e9']);
});

test('A2: la opción build del plugin pasa por la misma validación que CVDD_BUILD y --build, antes de emitir nada', async () => {
  for (const build of ['a b', '   ', 'a/b', 'x'.repeat(65), '']) {
    const dir = proyectoMinimo();
    await assert.rejects(
      compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', build, env: BUILD })], mode: 'staging', centinela: true }),
      (e) => {
        assert.equal(e.message, `opción build «${build}» no es un id de build válido (letras, números y . _ + -, hasta 64 caracteres)`);
        return true;
      },
      JSON.stringify(build),
    );
    intacta(dir);
  }
  // Un id válido manda sobre CVDD_BUILD y queda en el build.
  const dir = proyectoMinimo();
  const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', build: 'opcion-1.0+x', env: BUILD })], mode: 'staging' });
  assert.equal(JSON.parse(readFileSync(join(salida, 'cvdd', 'misiones.json'), 'utf8')).build, 'opcion-1.0+x');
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

// Review review-b260dc71b3133434 (R1): una letra no ASCII pegada a una palabra de producción sigue cortando la palabra,
// como antes de 0087c38 (`prodø`, `prod名`, `livełódź`); las palabras de prueba con letras no ASCII no cambian.
test('S9: una letra no ASCII sin descomponer corta la palabra de producción (como antes)', () => {
  for (const n of ['prodø', 'prod名', 'liveł', 'øprod', 'produccionæ']) assert.equal(pareceProduccion(n), true, n);
  for (const n of ['staging', 'prüfung', 'ensayo', 'qa-ø', 'product', 'prodeu']) assert.equal(pareceProduccion(n), false, n);
});

// T2e: se quitan todos los caracteres de formato Unicode (\p{Cf}: U+00AD, U+180E, U+2061… además de los de ancho cero);
// lo que no es una palabra de producción entera sigue aceptado.
test('T2e: pareceProduccion y entornos_validacion rechazan variantes con caracteres de formato invisibles, NFKC y separadores', () => {
  const produccion = [
    '\u{1d429}\u{1d42b}\u{1d428}\u{1d41d}', 'pr‌od', 'pr‍od', 'pr⁠od', 'PROD_1', 'live.2', 'pro­d', 'pr᠎od', 'pr⁡od',
    'li­ve', 'prod­1', '­prod', 'prod­', 'pr‮od', 'pr\u{e0041}od',
  ];
  for (const valor of produccion) {
    assert.equal(pareceProduccion(valor), true, JSON.stringify(valor));
    assert.match(leerEntornosValidacion([valor]).problema ?? '', /no puede incluir producción/, JSON.stringify(valor));
  }
  for (const valor of ['reproduction', 'livestream', 'product', 'prodeu', 'staging', 'uat­-2']) {
    assert.equal(pareceProduccion(valor), false, JSON.stringify(valor));
    assert.ok(leerEntornosValidacion([valor]).lista, JSON.stringify(valor));
  }
});

// ── S10 (L24): el entorno del build llega a la evidencia ─────────────────────────────────────────────────
test('el `mode` de Vite, normalizado, es el entorno del build: va al módulo virtual, a lo que se compila y a cvdd/misiones.json (ayuda y off no lo llevan)', async () => {
  for (const [mode, esperado] of [['staging', 'staging'], ['QA', 'qa'], ['Preview', 'preview'], ['test', 'test']]) {
    const dir = proyectoMinimo();
    const salida = await compilar(dir, { plugins: [cvdd({ raiz: dir, modo: 'validacion', env: BUILD })], mode });
    // Lo que se puede observar sin depender de cómo minifica Vite: el entorno normalizado llega al código compilado como texto (y el
    // `mode` tal cual lo escribió quien compila, no), y a cvdd/misiones.json.
    const js = jsEmitido(salida);
    assert.match(js, new RegExp(`[\`"']${esperado}[\`"']`), `${mode}: el entorno «${esperado}» está en el bundle`);
    if (mode !== esperado) assert.doesNotMatch(js, new RegExp(`[\`"']${mode}[\`"']`), `${mode}: el nombre sin normalizar no llega al bundle`);
    assert.equal(JSON.parse(readFileSync(join(salida, 'cvdd', 'misiones.json'), 'utf8')).entorno, esperado, mode);
  }
  // Con espacios y mayúsculas, como lo deja la configuración: el módulo virtual exporta el nombre normalizado.
  const dir = proyectoMinimo();
  const p = cvdd({ raiz: dir, modo: 'validacion', env: BUILD });
  p.config({}, { command: 'build', mode: '  QA ' });
  assert.match(p.load('\0virtual:cvdd'), /^export const entorno = "qa";$/m);
  assert.match(p.load('\0virtual:cvdd'), /arrancar\(\{[^}]*\bentorno\b/);
  for (const modo of ['ayuda', 'off']) {
    const d = proyectoMinimo();
    const q = cvdd({ raiz: d, modo, env: BUILD });
    q.config({}, { command: 'build', mode: 'staging' });
    assert.doesNotMatch(q.load('\0virtual:cvdd'), /export const entorno/, modo);
  }
});
