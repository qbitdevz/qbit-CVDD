// Lógica del runtime sin navegador (docs/cvdd.md §7, §8.1): textos, comprobación, resultado, límites.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESULTADOS, armarResultado, crearControlLimites, decidirResultado, descripcionPaso, escaparHtml,
  esperarComprobacion, evaluarComprobacion, instruccionPaso, valorCoincide,
} from '../../runtime/nucleo.mjs';

const pantalla = (mapa) => (ancla) => (Object.hasOwn(mapa, ancla) ? mapa[ancla] : null);
const COMPROBACION = [
  { ancla: 'estado-pedido', contiene: 'Esperando aprobación' },
  { ancla: 'lista-deposito', no_contiene: 'Almacén Sur' },
];

test('los tres resultados son los de §8.1', () => {
  assert.deepEqual(RESULTADOS, ['aprobada', 'no_cumple', 'no_es_lo_que_quiero']);
});

test('escaparHtml: el texto del journey nunca se interpreta como HTML', () => {
  assert.equal(escaparHtml('<img src=x onerror="alert(1)"> & «ok»'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; «ok»');
});

test('evaluarComprobacion: contiene y no_contiene miran el texto en pantalla, sin importar espacios repetidos', () => {
  const r = evaluarComprobacion(COMPROBACION, pantalla({ 'estado-pedido': 'Esperando   aprobación\ndel encargado', 'lista-deposito': 'Sin pedidos para preparar.' }));
  assert.deepEqual(r.map(({ ancla, tipo, texto, ok }) => ({ ancla, tipo, texto, ok })), [
    { ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: true },
    { ancla: 'lista-deposito', tipo: 'no_contiene', texto: 'Almacén Sur', ok: true },
  ]);
  assert.equal(r[0].visto, 'Esperando aprobación del encargado');
});

test('evaluarComprobacion: una regla rota no cumple y deja lo que se vio', () => {
  const r = evaluarComprobacion(COMPROBACION, pantalla({ 'estado-pedido': 'Enviado al depósito', 'lista-deposito': 'Almacén Sur — $80.000' }));
  assert.deepEqual(r.map((c) => c.ok), [false, false]);
  assert.equal(r[1].visto, 'Almacén Sur — $80.000');
});

test('evaluarComprobacion: un ancla que no está nunca hace pasar un no_contiene en vacío', () => {
  const r = evaluarComprobacion(COMPROBACION, pantalla({}));
  assert.deepEqual(r.map((c) => c.ok), [false, false]);
  assert.equal(r[0].visto, null);
});

test('evaluarComprobacion: un item con contiene y no_contiene da dos comprobaciones', () => {
  const r = evaluarComprobacion([{ ancla: 'a', contiene: 'x', no_contiene: 'y' }], pantalla({ a: 'x z' }));
  assert.deepEqual(r.map((c) => [c.tipo, c.ok]), [['contiene', true], ['no_contiene', true]]);
});

test('evaluarComprobacion: lo que se vio se recorta a 500 caracteres', () => {
  const [c] = evaluarComprobacion([{ ancla: 'a', contiene: 'x' }], pantalla({ a: 'x'.repeat(900) }));
  assert.equal(c.visto.length, 500);
});

test('decidirResultado: si una comprobación falla es «no cumple», elija lo que elija la persona', () => {
  const falla = [{ ok: true }, { ok: false }];
  for (const eleccion of [undefined, 'aprobada', 'no_es_lo_que_quiero']) {
    assert.equal(decidirResultado({ comprobaciones: falla, eleccion }), 'no_cumple');
  }
});

test('decidirResultado: si todo cumple, decide la persona entre aprobada y no es lo que quiero', () => {
  const bien = [{ ok: true }];
  assert.equal(decidirResultado({ comprobaciones: bien, eleccion: 'aprobada' }), 'aprobada');
  assert.equal(decidirResultado({ comprobaciones: bien, eleccion: 'no_es_lo_que_quiero' }), 'no_es_lo_que_quiero');
});

test('decidirResultado: sin comprobaciones o sin elección válida no inventa un resultado', () => {
  assert.throws(() => decidirResultado({ comprobaciones: [{ ok: true }] }), /elegir/);
  assert.throws(() => decidirResultado({ comprobaciones: [{ ok: true }], eleccion: 'no_cumple' }), /elegir/);
  assert.throws(() => decidirResultado({ comprobaciones: [], eleccion: 'aprobada' }), /comprobaci/);
});

test('esperarComprobacion: reintenta hasta que la pantalla se actualiza', async () => {
  let t = 0;
  let lecturas = 0;
  const leer = (ancla) => {
    lecturas++;
    return lecturas < 5 ? 'Todavía no enviaste ningún pedido.' : 'Esperando aprobación del encargado';
  };
  const r = await esperarComprobacion([{ ancla: 'estado-pedido', contiene: 'Esperando aprobación' }], leer, {
    esperaMs: 1000, intervaloMs: 100, dormir: async (ms) => { t += ms; }, ahora: () => t,
  });
  assert.equal(r[0].ok, true);
  assert.ok(t >= 300 && t < 1000, `esperó ${t} ms`);
});

test('esperarComprobacion: al agotar la espera devuelve lo que se ve, sin colgarse', async () => {
  let t = 0;
  const r = await esperarComprobacion([{ ancla: 'a', contiene: 'x' }], () => 'y', {
    esperaMs: 500, intervaloMs: 100, dormir: async (ms) => { t += ms; }, ahora: () => t,
  });
  assert.equal(r[0].ok, false);
  assert.equal(r[0].visto, 'y');
  assert.ok(t <= 600);
});

test('valorCoincide: la opción de una lista se reconoce por su texto o por su valor; ignora espacios y mayúsculas', () => {
  assert.equal(valorCoincide('Almacén Sur', { value: 'x1', texto: 'Almacén Sur' }), true);
  assert.equal(valorCoincide('Almacén Sur', { value: ' almacén  sur ', texto: '' }), true);
  assert.equal(valorCoincide('Almacén Sur', { value: 'Kiosco Centro', texto: 'Kiosco Centro' }), false);
  assert.equal(valorCoincide(5, { value: '5', texto: '' }), true);
  assert.equal(valorCoincide('Almacén Sur', { value: '', texto: 'Elegí un comprador' }), false);
});

test('descripcionPaso: numera el paso, usa el texto del journey y lo escapa', () => {
  const d = descripcionPaso({ ancla: 'a', dice: 'Tocá <b>«Nuevo pedido»</b>.', evento: 'click' }, 0, 4);
  assert.equal(d.titulo, 'Paso 1 de 4');
  assert.equal(d.descripcion, 'Tocá &lt;b&gt;«Nuevo pedido»&lt;/b&gt;.');
});

test('instruccionPaso: dice en español qué hacer según el evento', () => {
  assert.equal(instruccionPaso({ evento: 'click' }), 'Tocá lo que está resaltado para seguir.');
  assert.equal(instruccionPaso({ evento: 'cambio', valor: 'Almacén Sur' }), 'Elegí «Almacén Sur» para seguir.');
  assert.equal(instruccionPaso({ evento: 'visible' }), null);
});

test('crearControlLimites: cuenta errores y tiempo y marca fricción solo al pasarse del límite, una vez por tipo', () => {
  let t = 1000;
  const c = crearControlLimites({ tiempo_maximo_s: 90, errores_tolerados: 1 }, () => t);
  assert.deepEqual(c.registrarError(), []); // 1 error: tolerado
  assert.deepEqual(c.registrarError(), [{ tipo: 'errores', limite: 1, real: 2 }]);
  assert.deepEqual(c.registrarError(), []); // ya marcado
  t += 91_000;
  assert.deepEqual(c.revisar(), [{ tipo: 'tiempo', limite: 90, real: 91 }]);
  assert.deepEqual(c.revisar(), []);
  assert.deepEqual(c.cerrar(), {
    duracion_s: 91, errores: 3,
    friccion: [{ tipo: 'errores', limite: 1, real: 2 }, { tipo: 'tiempo', limite: 90, real: 91 }],
  });
});

test('crearControlLimites: justo en el límite de tiempo no hay fricción; un instante después, sí, informada en segundos enteros', () => {
  let t = 0;
  const c = crearControlLimites({ tiempo_maximo_s: 90 }, () => t);
  t = 90_000;
  assert.deepEqual(c.revisar(), []);
  t = 90_001;
  assert.deepEqual(c.revisar(), [{ tipo: 'tiempo', limite: 90, real: 91 }]);
});

test('crearControlLimites: detener() para el reloj al terminar el último paso; decidir y escribir la cita no cuentan', () => {
  let t = 0;
  const c = crearControlLimites({ tiempo_maximo_s: 90 }, () => t);
  t = 80_000;
  c.detener();
  t = 500_000; // la persona se toma su tiempo para decidir
  assert.deepEqual(c.revisar(), []);
  assert.deepEqual(c.cerrar(), { duracion_s: 80, errores: 0, friccion: [] });
  t = 900_000;
  c.detener(); // una segunda vez no mueve la marca
  assert.equal(c.cerrar().duracion_s, 80);
});

test('crearControlLimites: si los pasos ya se pasaron del límite al detener, la fricción dice cuánto duraron los pasos', () => {
  let t = 0;
  const c = crearControlLimites({ tiempo_maximo_s: 90 }, () => t);
  t = 100_000;
  c.detener();
  t = 900_000;
  assert.deepEqual(c.cerrar(), { duracion_s: 100, errores: 0, friccion: [{ tipo: 'tiempo', limite: 90, real: 100 }] });
});

test('crearControlLimites: sin detener() sigue contando hasta cerrar (compatibilidad)', () => {
  let t = 0;
  const c = crearControlLimites({ tiempo_maximo_s: 10 }, () => t);
  t = 12_000;
  assert.equal(c.cerrar().duracion_s, 12);
});

test('crearControlLimites: sin límites no hay fricción', () => {
  let t = 0;
  const c = crearControlLimites(undefined, () => t);
  c.registrarError();
  t += 999_000;
  assert.deepEqual(c.cerrar(), { duracion_s: 999, errores: 1, friccion: [] });
});

test('armarResultado: arma el objeto que recibe alTerminar, con lo que hace falta para la evidencia de v0.3', () => {
  const journey = { id: 'J-01', contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] } };
  const r = armarResultado({
    journey, build: 'abc123', resultado: 'no_es_lo_que_quiero', cita: '  Quiero que pase igual.  ',
    comprobaciones: [{ ancla: 'a', tipo: 'contiene', texto: 'x', ok: true, visto: 'x' }],
    pasos: [{ ancla: 'b', evento: 'click', ms: 1200 }],
    cierre: { duracion_s: 40, errores: 0, friccion: [] }, inicio: '2026-04-02T15:00:00.000Z', fin: '2026-04-02T15:00:40.000Z',
  });
  assert.deepEqual(r, {
    cvdd: 1, modo: 'mision', journey: 'J-01', resultado: 'no_es_lo_que_quiero', cita: 'Quiero que pase igual.',
    contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] }, build: 'abc123',
    comprobacion: [{ ancla: 'a', tipo: 'contiene', texto: 'x', ok: true, visto: 'x' }],
    pasos: [{ ancla: 'b', evento: 'click', ms: 1200 }],
    duracion_s: 40, errores: 0, friccion: [], inicio: '2026-04-02T15:00:00.000Z', fin: '2026-04-02T15:00:40.000Z',
  });
  assert.throws(() => armarResultado({ ...{ journey, resultado: 'otra', comprobaciones: [], pasos: [], cierre: {} } }), /resultado/);
});

test('armarResultado: una cita vacía queda en null', () => {
  const journey = { id: 'J-01', contrato: { version: 1, rn: ['RN-01'] } };
  const r = armarResultado({ journey, resultado: 'aprobada', cita: '   ', comprobaciones: [], pasos: [], cierre: { duracion_s: 1, errores: 0, friccion: [] }, inicio: 'a', fin: 'b' });
  assert.equal(r.cita, null);
  assert.equal(r.build, null);
  assert.equal('req' in r.contrato, false);
});

// ── v0.3: persona y resultado para la evidencia ──────────────────────────────────────────────────────────
import { validarPersona } from '../../runtime/nucleo.mjs';

test('validarPersona: nombre, rol y organización, sin espacios de sobra y sin saltos de línea', () => {
  assert.deepEqual(validarPersona({ nombre: '  Marta   Gómez ', rol: 'encargado', organizacion: ' Distribuidora Norte' }), { ok: true, persona: { nombre: 'Marta Gómez', rol: 'encargado', organizacion: 'Distribuidora Norte' } });
  assert.deepEqual(validarPersona({ nombre: 'Ana\nPérez', rol: 'a\tb', organizacion: 'x' }).persona, { nombre: 'Ana Pérez', rol: 'a b', organizacion: 'x' });
  for (const [campo, etiqueta] of [['nombre', 'tu nombre'], ['rol', 'tu rol'], ['organizacion', 'tu organización']]) {
    const v = validarPersona({ nombre: 'a', rol: 'b', organizacion: 'c', [campo]: '   ' });
    assert.deepEqual(v, { ok: false, campo, motivo: `Escribí ${etiqueta} para empezar.` });
  }
  assert.deepEqual(validarPersona({ nombre: 'a'.repeat(101), rol: 'b', organizacion: 'c' }), { ok: false, campo: 'nombre', motivo: 'Tu nombre es demasiado largo (100 caracteres como máximo).' });
  assert.equal(validarPersona({ nombre: 'a\u0000b', rol: 'b', organizacion: 'c' }).ok, false);
  assert.equal(validarPersona({ nombre: undefined, rol: 'b', organizacion: 'c' }).ok, false);
  // S11 N1: «|» y «·» separan los campos de la evidencia; se rechazan en el formulario, con el motivo y el campo.
  assert.deepEqual(validarPersona({ nombre: 'Ana | Pérez', rol: 'b', organizacion: 'c' }), { ok: false, campo: 'nombre', motivo: 'Tu nombre no puede tener «|» ni «·»: escribilo sin esos caracteres.' });
  assert.deepEqual(validarPersona({ nombre: 'a', rol: 'jefe · norte', organizacion: 'c' }), { ok: false, campo: 'rol', motivo: 'Tu rol no puede tener «|» ni «·»: escribilo sin esos caracteres.' });
  assert.deepEqual(validarPersona({ nombre: 'a', rol: 'b', organizacion: 'Ñandú · Cía' }), { ok: false, campo: 'organizacion', motivo: 'Tu organización no puede tener «|» ni «·»: escribilo sin esos caracteres.' });
  assert.equal(validarPersona(null).ok, false);
});

test('armarResultado: suma la persona, la huella, el entorno, el espacio y la fecha cuando se dan; sin ellos no cambia nada', () => {
  const journey = { id: 'J-01', huella: '0123456789abcdef', contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] } };
  const persona = { nombre: 'Marta Gómez', rol: 'encargado', organizacion: 'Distribuidora Norte' };
  const r = armarResultado({
    journey, build: 'abc123', resultado: 'aprobada', cita: null, comprobaciones: [], pasos: [], cierre: { duracion_s: 1, errores: 0, friccion: [] },
    inicio: 'a', fin: 'b', persona, entorno: 'staging', espacio: 'esp-1', fecha: '2026-04-02T15:20:00-03:00',
  });
  assert.deepEqual({ persona: r.persona, huella: r.huella, entorno: r.entorno, espacio: r.espacio, fecha: r.fecha }, { persona, huella: '0123456789abcdef', entorno: 'staging', espacio: 'esp-1', fecha: '2026-04-02T15:20:00-03:00' });
  assert.notEqual(r.persona, persona, 'es una copia');
  const sin = armarResultado({ journey: { id: 'J-01', contrato: { version: 1, rn: ['RN-01'] } }, resultado: 'aprobada', cita: null, comprobaciones: [], pasos: [], cierre: { duracion_s: 1, errores: 0, friccion: [] }, inicio: 'a', fin: 'b' });
  for (const k of ['persona', 'huella', 'entorno', 'espacio', 'fecha']) assert.equal(k in sin, false, k);
});
