// v0.5 · Lo que el agente ingenuo puede hacer (docs/cvdd.md §11.1): un conjunto cerrado de acciones por rol y nombre accesible. Cualquier otra cosa
// se rechaza y cuenta como duda. CVDD, no el modelo, decide qué paso del journey era cada acción (seguimiento) y arma el informe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cargarConfig, cargarJourneys } from '../../scripts/lib/journey.mjs';
import { textosParaElAgente } from '../../scripts/agente/prompt.mjs';
import { validarAccion } from '../../scripts/agente/acciones.mjs';
import { crearSeguimiento } from '../../scripts/agente/seguimiento.mjs';
import { armarInforme, formatearInformes, unaLinea } from '../../scripts/agente/informe.mjs';
import { EJEMPLO } from './helpers.mjs';

const { config } = cargarConfig(EJEMPLO);
const journey = cargarJourneys(EJEMPLO, config).find((e) => e.journey?.id === 'J-01').journey;
const textos = textosParaElAgente(journey);
const validar = (nombre, entrada) => validarAccion({ nombre, entrada }, { textos });

test('clic: por rol y nombre accesible', () => {
  const v = validar('clic', { rol: 'button', nombre: 'Nuevo pedido', motivo: 'Es lo primero que dice la tarea.' });
  assert.deepEqual(v, { ok: true, tipo: 'clic', rol: 'button', nombre: 'Nuevo pedido', motivoModelo: 'Es lo primero que dice la tarea.', descripcion: 'Clic en el botón «Nuevo pedido»' });
});

test('elegir_opcion: por la etiqueta visible de la opción', () => {
  const v = validar('elegir_opcion', { rol: 'combobox', nombre: 'Comprador', opcion: 'Almacén Sur', motivo: 'La tarea dice Almacén Sur.' });
  assert.deepEqual(v, { ok: true, tipo: 'elegir_opcion', rol: 'combobox', nombre: 'Comprador', opcion: 'Almacén Sur', motivoModelo: 'La tarea dice Almacén Sur.', descripcion: 'Elegir «Almacén Sur» en la lista desplegable «Comprador»' });
});

test('escribir_texto: solo un texto que la tarea le pide escribir', () => {
  const v = validar('escribir_texto', { rol: 'spinbutton', nombre: 'Cantidad', texto: '5', motivo: 'Pide 5 bolsas.' });
  assert.equal(v.ok, true);
  assert.equal(v.descripcion, 'Escribir «5» en el campo numérico «Cantidad»');
  // «50» no está en la tarea como número suelto aunque «$50.000» lo contenga; «Almacén Sur» sí está.
  assert.equal(validar('escribir_texto', { rol: 'textbox', nombre: 'Buscar', texto: '50', motivo: 'x' }).ok, false);
  assert.equal(validar('escribir_texto', { rol: 'textbox', nombre: 'Buscar', texto: 'almacén   sur', motivo: 'x' }).ok, true, 'sin importar mayúsculas ni espacios de más');
  const no = validar('escribir_texto', { rol: 'textbox', nombre: 'Notas', texto: 'mi contraseña es 1234', motivo: 'x' });
  assert.deepEqual(no, { ok: false, descripcion: 'Escribir «mi contraseña es 1234» en el campo de texto «Notas»', resultado: 'no permitido (solo podés escribir textos que la tarea te pide)' });
});

test('me_rindo y termine cierran la corrida, con el motivo en una línea', () => {
  assert.deepEqual(validar('me_rindo', { motivo: 'No veo cómo elegir al comprador.' }), { ok: true, tipo: 'me_rindo', motivoModelo: 'No veo cómo elegir al comprador.', descripcion: 'Rendirse' });
  assert.deepEqual(validar('termine', { motivo: 'Ya se ve el estado.' }), { ok: true, tipo: 'termine', motivoModelo: 'Ya se ve el estado.', descripcion: 'Dar la tarea por terminada' });
});

test('cualquier otra cosa se rechaza, con un resultado que el modelo puede leer', () => {
  const rechazos = [
    ['navegar', { url: 'https://example.com' }],
    ['evaluar_js', { codigo: 'alert(1)' }],
    ['constructor', {}],
    ['__proto__', {}],
    ['toString', {}],
    ['clic', { rol: 'heading', nombre: 'Estado del pedido', motivo: 'x' }],
    ['clic', { rol: 'textbox', nombre: 'Cantidad', motivo: 'x' }],
    ['clic', { rol: 'button', nombre: '', motivo: 'x' }],
    ['clic', { rol: 'button', nombre: '   ', motivo: 'x' }],
    ['clic', { rol: 'button', nombre: 7, motivo: 'x' }],
    ['clic', { rol: 'button', nombre: 'a'.repeat(201), motivo: 'x' }],
    ['clic', { nombre: 'Nuevo pedido', motivo: 'x' }],
    ['clic', 'Nuevo pedido'],
    ['clic', null],
    ['clic', ['button', 'Nuevo pedido']],
    ['elegir_opcion', { rol: 'button', nombre: 'Comprador', opcion: 'Almacén Sur', motivo: 'x' }],
    ['elegir_opcion', { rol: 'combobox', nombre: 'Comprador', motivo: 'x' }],
    ['elegir_opcion', { rol: 'combobox', nombre: 'Comprador', opcion: '', motivo: 'x' }],
    ['escribir_texto', { rol: 'button', nombre: 'Cantidad', texto: '5', motivo: 'x' }],
    ['escribir_texto', { rol: 'textbox', nombre: 'Cantidad', motivo: 'x' }],
  ];
  for (const [nombre, entrada] of rechazos) {
    const v = validarAccion({ nombre, entrada }, { textos });
    assert.equal(v.ok, false, `${nombre} ${JSON.stringify(entrada)}`);
    assert.equal(typeof v.resultado, 'string');
    assert.ok(v.resultado.startsWith('no es una acción válida') || v.resultado.startsWith('no permitido'), v.resultado);
    assert.equal(typeof v.descripcion, 'string');
  }
  assert.equal(validarAccion(null, { textos }).ok, false);
  assert.equal(validarAccion({}, { textos }).ok, false);
  assert.equal(validarAccion({ nombre: 'clic' }, { textos }).ok, false);
});

test('el motivo del modelo se limpia: una línea, sin caracteres de control, recortado', () => {
  const v = validar('termine', { motivo: 'Listo.\n\u001b[31mROJO\u001b[0m  otra línea\t\u0007' });
  assert.equal(v.motivoModelo, 'Listo. [31mROJO [0m otra línea');
  assert.equal(unaLinea('x'.repeat(500), 200), `${'x'.repeat(199)}…`);
  assert.equal(unaLinea(undefined), '');
  assert.equal(unaLinea({ a: 1 }), '');
  assert.equal(validar('termine', {}).motivoModelo, '');
});

// ── Seguimiento: qué paso del journey era cada acción (lo decide CVDD, el modelo no lo sabe) ─────────────
const PASOS = journey.pasos;
const hecha = (tipo, ancla, extra = {}) => ({ tipo, ancla, ...extra });

test('seguimiento: el recorrido ideal encuentra los cuatro pasos sin dudas', () => {
  const s = crearSeguimiento(PASOS);
  assert.deepEqual(s.registrar(hecha('clic', 'btn-nuevo-pedido')), { avanza: true, paso: 1 });
  assert.deepEqual(s.registrar(hecha('elegir_opcion', 'sel-comprador', { valor: { valor: 'Almacén Sur', etiqueta: 'Almacén Sur' } })), { avanza: true, paso: 2 });
  assert.deepEqual(s.registrar(hecha('elegir_opcion', 'sel-producto', { valor: { valor: 'Harina 000 x 25 kg', etiqueta: 'Harina 000 x 25 kg' } })), { avanza: true, paso: 3 });
  assert.deepEqual(s.registrar(hecha('clic', 'btn-enviar-pedido')), { avanza: true, paso: 4 });
  const r = s.resumen();
  assert.equal(r.perdidoEn, null);
  assert.deepEqual(r.pasos.map((p) => [p.n, p.encontrado, p.sinDudas, p.dudas]), [[1, true, true, 0], [2, true, true, 0], [3, true, true, 0], [4, true, true, 0]]);
  assert.deepEqual(r.pasos.map((p) => p.dice), journey.pasos.map((p) => p.dice));
  assert.equal(r.sobrantes, 0);
});

test('seguimiento: los pasos se pueden hacer en otro orden (comprador y producto) sin que cuente como duda', () => {
  const s = crearSeguimiento(PASOS);
  s.registrar(hecha('clic', 'btn-nuevo-pedido'));
  assert.equal(s.registrar(hecha('elegir_opcion', 'sel-producto', { valor: { valor: 'Harina 000 x 25 kg', etiqueta: 'Harina 000 x 25 kg' } })).avanza, true);
  assert.equal(s.registrar(hecha('elegir_opcion', 'sel-comprador', { valor: { valor: 'Almacén Sur', etiqueta: 'Almacén Sur' } })).avanza, true);
  assert.equal(s.resumen().pasos.every((p) => p.sinDudas || p.n === 4), true);
});

test('seguimiento: una acción rechazada, a otro elemento o repetida es una duda del primer paso que falta', () => {
  const s = crearSeguimiento(PASOS);
  s.registrar(hecha('clic', 'btn-nuevo-pedido'));
  assert.deepEqual(s.registrar({ tipo: 'clic', rechazada: 'no se pudo (no se ve o no está habilitado)', motivoModelo: 'Pruebo enviar.' }), { avanza: false, paso: null });
  assert.deepEqual(s.registrar(hecha('clic', null, { motivoModelo: 'Parece que es esto.' })), { avanza: false, paso: null });
  assert.deepEqual(s.registrar(hecha('clic', 'btn-nuevo-pedido', { motivoModelo: 'Otra vez.' })), { avanza: false, paso: null });
  const r = s.resumen();
  assert.equal(r.perdidoEn, 2);
  assert.deepEqual(r.pasos.map((p) => [p.n, p.encontrado, p.sinDudas, p.dudas]), [[1, true, true, 0], [2, false, false, 3], [3, false, false, 0], [4, false, false, 0]]);
  assert.deepEqual(r.pasos[1].motivosDelModelo, ['Pruebo enviar.', 'Parece que es esto.', 'Otra vez.']);
});

test('seguimiento: un paso encontrado después de dudar es «encontrado, con dudas»', () => {
  const s = crearSeguimiento(PASOS);
  s.registrar(hecha('clic', 'btn-nuevo-pedido'));
  s.registrar({ tipo: 'clic', rechazada: 'no hay un botón así' });
  s.registrar(hecha('elegir_opcion', 'sel-comprador', { valor: { valor: 'Almacén Sur', etiqueta: 'Almacén Sur' } }));
  const r = s.resumen();
  assert.deepEqual([r.pasos[1].encontrado, r.pasos[1].sinDudas, r.pasos[1].dudas], [true, false, 1]);
  assert.equal(r.perdidoEn, 2);
});

test('seguimiento: el elemento justo pero la acción o el valor equivocado no es el paso', () => {
  const s = crearSeguimiento(PASOS);
  s.registrar(hecha('clic', 'btn-nuevo-pedido'));
  assert.equal(s.registrar(hecha('clic', 'sel-comprador')).avanza, false, 'un clic no es elegir una opción');
  assert.equal(s.registrar(hecha('elegir_opcion', 'sel-comprador', { valor: { valor: 'Kiosco Centro', etiqueta: 'Kiosco Centro' } })).avanza, false, 'otra opción');
  assert.equal(s.registrar(hecha('elegir_opcion', 'btn-enviar-pedido', { valor: null })).avanza, false, 'elegir en un botón');
  // El valor del paso puede ser el valor o la etiqueta de la opción.
  assert.equal(s.registrar(hecha('elegir_opcion', 'sel-comprador', { valor: { valor: 'c-7', etiqueta: 'Almacén Sur' } })).avanza, true);
});

test('seguimiento: acciones de más después de terminar los pasos quedan como sobrantes', () => {
  const s = crearSeguimiento(PASOS.slice(0, 1));
  s.registrar(hecha('clic', 'btn-nuevo-pedido'));
  s.registrar(hecha('clic', 'btn-enviar-pedido'));
  const r = s.resumen();
  assert.equal(r.sobrantes, 1);
  assert.equal(r.perdidoEn, null);
});

test('seguimiento: un paso «visible» no pide acción: cuenta si se ve al final', () => {
  const pasos = [{ ancla: 'a', evento: 'visible', dice: 'Mirá el estado.' }, { ancla: 'b', evento: 'click', dice: 'Tocá Guardar.' }];
  const s = crearSeguimiento(pasos);
  s.registrar({ tipo: 'clic', rechazada: 'no hay un botón así' });
  const con = s.resumen({ visibles: { a: true } });
  assert.deepEqual(con.pasos.map((p) => [p.n, p.encontrado, p.dudas]), [[1, true, 0], [2, false, 1]], 'la duda es del primer paso que pide una acción');
  assert.equal(con.perdidoEn, 2);
  assert.equal(s.resumen({ visibles: { a: false } }).pasos[0].encontrado, false);
  assert.equal(s.resumen().pasos[0].encontrado, false);
});

// ── Informe ─────────────────────────────────────────────────────────────────────────────────────────────
const BASE = {
  journey, entorno: 'http://127.0.0.1:4173',
  modelo: { proveedor: 'anthropic', id: 'claude-haiku-5-5' },
  uso: { entrada: 4900, salida: 330, llamadas: 6 },
  limites: { maxAcciones: 20, maxTokens: 80000 },
};
const OK = [
  { ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: true, visto: 'Esperando aprobación del encargado' },
  { ancla: 'lista-deposito', tipo: 'no_contiene', texto: 'Almacén Sur', ok: true, visto: 'Sin pedidos para preparar.' },
];

function seguimientoIdeal() {
  const s = crearSeguimiento(PASOS);
  s.registrar(hecha('clic', 'btn-nuevo-pedido'));
  s.registrar(hecha('elegir_opcion', 'sel-comprador', { valor: { valor: 'Almacén Sur', etiqueta: 'Almacén Sur' } }));
  s.registrar(hecha('elegir_opcion', 'sel-producto', { valor: { valor: 'Harina 000 x 25 kg', etiqueta: 'Harina 000 x 25 kg' } }));
  s.registrar(hecha('clic', 'btn-enviar-pedido'));
  return s;
}

test('informe: llegó al resultado, lo dice CVDD y el modelo solo aporta sus palabras, marcadas como suyas', () => {
  const inf = armarInforme({ ...BASE, seguimiento: seguimientoIdeal().resumen(), comprobacion: OK, termino: 'termine', razon: 'Se ve «Esperando aprobación».', acciones: { hechas: 4, rechazadas: 0 } });
  assert.equal(inf.alcanzado, true);
  assert.equal(inf.termino, 'termine');
  assert.deepEqual(inf.palabrasDelModelo, { motivo: 'Se ve «Esperando aprobación».', nota: 'son palabras del modelo, no un hallazgo de CVDD' });
  assert.deepEqual(inf.sugerencias, []);
  assert.deepEqual(inf.uso, { entrada: 4900, salida: 330, total: 5230, llamadas: 6 });
  assert.deepEqual(inf.acciones, { hechas: 4, rechazadas: 0, max: 20 });
  assert.equal(inf.perdidoEn, null);
  assert.deepEqual(inf.modelo, { proveedor: 'anthropic', id: 'claude-haiku-5-5' });
  const texto = formatearInformes([inf]);
  assert.ok(texto.includes('CVDD agente · J-01 · Un pedido que supera el crédito espera al encargado'));
  assert.ok(texto.includes('Modelo: anthropic · claude-haiku-5-5 · 4 acciones · 5.230 tokens (4.900 de entrada, 330 de salida) en 6 llamadas'));
  assert.ok(texto.includes('✔ Llegó al resultado esperado. Lo comprobó CVDD en la pantalla; no es la opinión del modelo.'));
  assert.ok(texto.includes('  ✔ estado-pedido contiene «Esperando aprobación»'));
  assert.ok(texto.includes('  ✔ lista-deposito no contiene «Almacén Sur»'));
  assert.ok(texto.includes('  ✔ 1. Tocá «Nuevo pedido» para empezar. — lo encontró sin dudar'));
  assert.ok(texto.includes('Palabras del modelo (no son un hallazgo de CVDD): «Se ve «Esperando aprobación».»'));
  assert.equal(texto.includes('Sugerencias'), false);
});

test('informe: se perdió en un paso → dónde, sus palabras y «revisá el texto del paso N»; nunca reescribe el journey', () => {
  const s = crearSeguimiento(PASOS);
  s.registrar(hecha('clic', 'btn-nuevo-pedido'));
  s.registrar({ tipo: 'clic', rechazada: 'no se pudo (no se ve o no está habilitado)', motivoModelo: 'Pruebo enviar el pedido.' });
  const comprobacion = [{ ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: false, visto: 'Todavía no enviaste ningún pedido.' }, OK[1]];
  const inf = armarInforme({ ...BASE, seguimiento: s.resumen(), comprobacion, termino: 'me_rindo', razon: 'No veo cómo elegir al comprador.', acciones: { hechas: 1, rechazadas: 1 } });
  assert.equal(inf.alcanzado, false);
  assert.equal(inf.perdidoEn, 2);
  assert.deepEqual(inf.sugerencias, ['Revisá el texto del paso 2: «Elegí Almacén Sur. Le quedan $50.000 de crédito.»'], 'solo donde se perdió: de los pasos que no llegó a ver no se sabe nada');
  const texto = formatearInformes([inf]);
  assert.ok(texto.includes('✖ No llegó al resultado esperado. Lo comprobó CVDD en la pantalla; no es la opinión del modelo.'));
  assert.ok(texto.includes('  ✖ estado-pedido contiene «Esperando aprobación»: se vio «Todavía no enviaste ningún pedido.»'));
  assert.ok(texto.includes('  ✔ 1. Tocá «Nuevo pedido» para empezar. — lo encontró sin dudar'));
  assert.ok(texto.includes('  ✖ 2. Elegí Almacén Sur. Le quedan $50.000 de crédito. — no lo encontró (1 intento que no avanzaba)'));
  assert.ok(texto.includes('  ✖ 3. Agregá 5 bolsas de Harina 000. El pedido llega a $80.000. — no llegó a este paso'));
  assert.ok(texto.includes('Se perdió en el paso 2.'));
  assert.ok(texto.includes('Cómo terminó: el modelo dijo «me rindo».'));
  assert.ok(texto.includes('Palabras del modelo (no son un hallazgo de CVDD): «No veo cómo elegir al comprador.»'));
  assert.ok(texto.includes('    El modelo dijo (palabras del modelo): «Pruebo enviar el pedido.»'));
  assert.ok(texto.includes('Sugerencias:\n  · Revisá el texto del paso 2: «Elegí Almacén Sur. Le quedan $50.000 de crédito.»'));
});

test('informe: dijo «terminé» pero CVDD no ve el resultado: no alcanzó, y avisa que no parece un problema del texto', () => {
  const comprobacion = [{ ancla: 'estado-pedido', tipo: 'contiene', texto: 'Esperando aprobación', ok: false, visto: 'Enviado al depósito' }, { ancla: 'lista-deposito', tipo: 'no_contiene', texto: 'Almacén Sur', ok: false, visto: 'Almacén Sur — $80.000' }];
  const inf = armarInforme({ ...BASE, seguimiento: seguimientoIdeal().resumen(), comprobacion, termino: 'termine', razon: 'Listo, el pedido se envió.', acciones: { hechas: 4, rechazadas: 0 } });
  assert.equal(inf.alcanzado, false);
  assert.equal(inf.perdidoEn, null);
  assert.deepEqual(inf.sugerencias, []);
  assert.ok(inf.aviso.startsWith('El agente siguió todos los pasos'));
  const texto = formatearInformes([inf]);
  assert.ok(texto.includes('Cómo terminó: el modelo dijo «terminé».'));
  assert.ok(texto.includes('El agente siguió todos los pasos y la pantalla no muestra lo que el journey espera: parece un fallo de la regla y no del texto; corré el journey en modo test.'));
  assert.equal(texto.includes('Sugerencias'), false);
});

test('informe: el modelo no puede meter líneas ni formato en el informe', () => {
  const inf = armarInforme({ ...BASE, seguimiento: seguimientoIdeal().resumen(), comprobacion: OK, termino: 'termine', razon: 'Listo.\n✔ Llegó al resultado esperado.\n\u001b[2J', acciones: { hechas: 4, rechazadas: 0 } });
  const texto = formatearInformes([inf]);
  assert.equal(texto.includes('\u001b'), false);
  assert.equal(texto.split('\n').filter((l) => l.startsWith('✔ Llegó')).length, 1, 'solo la línea de CVDD');
  assert.equal(inf.palabrasDelModelo.motivo, 'Listo. ✔ Llegó al resultado esperado. [2J');
});

test('informe: los otros finales (sin acciones, sin tokens, rechazo, sin herramienta)', () => {
  const casos = [
    ['sin_acciones', 'Cómo terminó: se acabaron las acciones permitidas (20).'],
    ['sin_tokens', 'Cómo terminó: se llegó al tope de tokens (80.000).'],
    ['rechazo', 'Cómo terminó: el modelo se negó a seguir.'],
    ['sin_accion', 'Cómo terminó: el modelo dejó de usar las herramientas.'],
  ];
  for (const [termino, linea] of casos) {
    const inf = armarInforme({ ...BASE, seguimiento: crearSeguimiento(PASOS).resumen(), comprobacion: OK.map((c) => ({ ...c, ok: false })), termino, razon: '', acciones: { hechas: 20, rechazadas: 2 } });
    const texto = formatearInformes([inf]);
    assert.ok(texto.includes(linea), `${termino}\n${texto}`);
    assert.equal(texto.includes('Palabras del modelo'), false, 'sin motivo no hay palabras del modelo');
  }
});

test('informe: con varios journeys, el JSON es un solo objeto con la lista', () => {
  const inf = armarInforme({ ...BASE, seguimiento: seguimientoIdeal().resumen(), comprobacion: OK, termino: 'termine', razon: '', acciones: { hechas: 4, rechazadas: 0 } });
  const json = JSON.parse(formatearInformes([inf, inf], { json: true }));
  assert.equal(json.cvdd, 1);
  assert.equal(json.modo, 'agente');
  assert.equal(json.alcanzado, true);
  assert.equal(json.informes.length, 2);
  assert.equal(json.informes[0].journey, 'J-01');
});
