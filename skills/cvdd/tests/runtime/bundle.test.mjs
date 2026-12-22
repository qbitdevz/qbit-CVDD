// Paso de build que convierte los journeys del proyecto en el JSON que carga el navegador (docs/cvdd.md §7.3).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { construirBundle, construirJourneys, entradaJourney, huellaJourney } from '../../scripts/bundle/bundle.mjs';
import { cargarConfig, cargarJourneys } from '../../scripts/lib/journey.mjs';
import { copiarEjemplo, escribir, journeyYaml, leer, limpiar, reemplazar } from './helpers.mjs';

afterEach(limpiar);

const ENTRADA_J01_AYUDA = {
  id: 'J-01', titulo: 'Un pedido que supera el crédito espera al encargado', rol: 'vendedor', ruta: '/', modos: ['ayuda'],
  espera: 'El pedido queda esperando la aprobación del encargado y no llega al depósito.',
  pasos: [
    { ancla: 'btn-nuevo-pedido', dice: 'Tocá «Nuevo pedido» para empezar.', evento: 'click' },
    { ancla: 'sel-comprador', dice: 'Elegí Almacén Sur. Le quedan $50.000 de crédito.', evento: 'cambio', valor: 'Almacén Sur' },
    { ancla: 'sel-producto', dice: 'Agregá 5 bolsas de Harina 000. El pedido llega a $80.000.', evento: 'cambio', valor: 'Harina 000 x 25 kg' },
    { ancla: 'btn-enviar-pedido', dice: 'Enviá el pedido. Fijate qué pasa cuando supera el crédito del comprador.', evento: 'click' },
  ],
};

test('validacion: J-01 del ejemplo lleva solo lo que el runner necesita, con misión y ayuda', () => {
  const dir = copiarEjemplo();
  const r = construirBundle(dir, { modo: 'validacion', build: 'abc123', entorno: 'staging' });
  assert.deepEqual(r.problemas, []);
  assert.equal(r.ok, true);
  assert.equal(r.bundle.cvdd, 1);
  assert.equal(r.bundle.modo, 'validacion');
  assert.equal(r.bundle.build, 'abc123');
  assert.equal(r.bundle.journeys.length, 1);
  const { huella, ...j } = r.bundle.journeys[0];
  assert.match(huella, /^[0-9a-f]{16}$/);
  assert.deepEqual(j, {
    ...ENTRADA_J01_AYUDA,
    modos: ['mision', 'ayuda'],
    contrato: { version: 2, req: 'REQ-03', rn: ['RN-02'] },
    cita: 'REQ-03 · RN-02',
    comprobacion: [
      { ancla: 'estado-pedido', contiene: 'Esperando aprobación' },
      { ancla: 'lista-deposito', no_contiene: 'Almacén Sur' },
    ],
    limites: { tiempo_maximo_s: 90, errores_tolerados: 1 },
  });
  // Nunca viajan al navegador los datos de prueba ni los sellos.
  const texto = JSON.stringify(r.bundle);
  assert.equal(texto.includes('credito_disponible'), false);
  assert.equal(texto.includes('sha256'), false);
  assert.equal(texto.includes('datos'), false);
});

test('ayuda: sin comprobación, sin límites, sin contrato y sin huella (nada de eso va a producción)', () => {
  const dir = copiarEjemplo();
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, true);
  assert.equal(r.bundle.modo, 'ayuda');
  assert.equal(r.bundle.build, null);
  assert.deepEqual(r.bundle.journeys, [ENTRADA_J01_AYUDA]);
});

test('solo entran los journeys del modo: uno solo de test queda fuera y uno solo de ayuda no entra en misión', () => {
  const dir = copiarEjemplo();
  escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['test'] }));
  escribir(dir, 'cvdd/journeys/vendedor/J-03.yaml', journeyYaml({ id: 'J-03', modos: ['ayuda'] }));
  escribir(dir, 'cvdd/journeys/vendedor/J-04.yaml', journeyYaml({ id: 'J-04', modos: ['mision'] }));
  const v = construirBundle(dir, { modo: 'validacion', entorno: 'staging' }).bundle.journeys;
  assert.deepEqual(v.map((j) => [j.id, j.modos, 'comprobacion' in j]), [
    ['J-01', ['mision', 'ayuda'], true], ['J-03', ['ayuda'], false], ['J-04', ['mision'], true],
  ]);
  const a = construirBundle(dir, { modo: 'ayuda' }).bundle.journeys;
  assert.deepEqual(a.map((j) => j.id), ['J-01', 'J-03']);
});

test('un journey inválido corta el build y dice cuál y por qué; no sale ningún bundle', () => {
  const dir = copiarEjemplo();
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', '    dice: "Tocá «Nuevo pedido» para empezar."\n', '');
  const r = construirBundle(dir, { modo: 'validacion', entorno: 'staging' });
  assert.equal(r.ok, false);
  assert.equal(r.bundle, undefined);
  assert.deepEqual(r.problemas, ['cvdd/journeys/vendedor/J-01.yaml: paso 1: falta «dice»']);
});

test('un YAML roto o un id repetido también cortan el build', () => {
  const dir = copiarEjemplo();
  escribir(dir, 'cvdd/journeys/vendedor/J-09.yaml', 'cvdd: 1\nid: [\n');
  escribir(dir, 'cvdd/journeys/vendedor/J-10.yaml', journeyYaml({ id: 'J-01' }));
  const r = construirBundle(dir, { modo: 'validacion', entorno: 'staging' });
  assert.equal(r.ok, false);
  assert.equal(r.problemas.length, 2);
  assert.match(r.problemas[0], /^cvdd\/journeys\/vendedor\/J-09\.yaml: YAML inválido/);
  assert.match(r.problemas[1], /^cvdd\/journeys\/vendedor\/J-10\.yaml: el id J-01 está repetido/);
});

test('un journey inválido de solo test también corta: el build no deja pasar journeys rotos', () => {
  const dir = copiarEjemplo();
  escribir(dir, 'cvdd/journeys/vendedor/J-02.yaml', journeyYaml({ id: 'J-02', modos: ['test'] }).replace('evento: click', 'evento: tocar'));
  const r = construirBundle(dir, { modo: 'ayuda' });
  assert.equal(r.ok, false);
  assert.match(r.problemas[0], /J-02\.yaml: paso 1: evento «tocar» inválido/);
});

test('sin cvdd.yaml el build dice qué falta', () => {
  const dir = copiarEjemplo();
  escribir(dir, 'cvdd/cvdd.yaml', 'roles: [vendedor]\n');
  const r = construirBundle(dir, { modo: 'validacion', entorno: 'staging' });
  assert.equal(r.ok, false);
  assert.match(r.problemas[0], /^cvdd\/cvdd\.yaml: /);
});

test('el bundle es determinista y serializable', () => {
  const dir = copiarEjemplo();
  const a = JSON.stringify(construirBundle(dir, { modo: 'validacion', build: 'x', entorno: 'staging' }).bundle);
  const b = JSON.stringify(construirBundle(dir, { modo: 'validacion', build: 'x', entorno: 'staging' }).bundle);
  assert.equal(a, b);
  assert.deepEqual(JSON.parse(a), construirBundle(dir, { modo: 'validacion', build: 'x', entorno: 'staging' }).bundle);
});

test('un modo que no es ayuda ni validacion es un error de uso', () => {
  const dir = copiarEjemplo();
  for (const modo of ['off', 'mision', undefined]) {
    assert.throws(() => construirBundle(dir, { modo }), /ayuda.*validacion/);
  }
});

function journeyDelEjemplo(dir) {
  const { config } = cargarConfig(dir);
  return cargarJourneys(dir, config)[0].journey;
}

test('huella: cambia si cambia un paso o una comprobación; no si cambian un comentario o el orden de las claves', () => {
  const dir = copiarEjemplo();
  const base = huellaJourney(journeyDelEjemplo(dir));
  assert.match(base, /^[0-9a-f]{16}$/);
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'propuesto-por-agente   # RN-02 no tiene Ejemplo aprobado en el contrato v2', 'propuesto-por-agente   # otro comentario');
  assert.equal(huellaJourney(journeyDelEjemplo(dir)), base);
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'contiene: "Esperando aprobación"', 'contiene: "Esperando la aprobación"');
  const cambiada = huellaJourney(journeyDelEjemplo(dir));
  assert.notEqual(cambiada, base);
  reemplazar(dir, 'cvdd/journeys/vendedor/J-01.yaml', 'dice: "Tocá «Nuevo pedido» para empezar."', 'dice: "Tocá «Nuevo pedido»."');
  assert.notEqual(huellaJourney(journeyDelEjemplo(dir)), cambiada);
});

test('la huella del bundle es la del journey, y es la misma sea cual sea el modo con que se arme', () => {
  const dir = copiarEjemplo();
  const j = journeyDelEjemplo(dir);
  assert.equal(construirBundle(dir, { modo: 'validacion', entorno: 'staging' }).bundle.journeys[0].huella, huellaJourney(j));
  assert.equal(entradaJourney(j, 'validacion').huella, huellaJourney(j));
  assert.equal(leer(dir, 'cvdd/journeys/vendedor/J-01.yaml').includes('huella'), false);
});

test('v0.3: el bundle de validacion lleva el entorno del build (para la evidencia); el de ayuda no lo lleva', () => {
  const dir = copiarEjemplo();
  const v = construirBundle(dir, { modo: 'validacion', build: 'abc123', entorno: 'staging' }).bundle;
  assert.equal(v.entorno, 'staging');
  assert.equal('entorno' in construirBundle(dir, { modo: 'ayuda', entorno: 'staging' }).bundle, false);
});

test('S10 (L24): el bundle de validacion no se arma sin el entorno del build (ausente, null, vacío o que no es texto): la evidencia no diría dónde se probó', () => {
  const dir = copiarEjemplo();
  for (const entorno of [undefined, null, '', '   ', 3, {}, []]) {
    const r = construirBundle(dir, { modo: 'validacion', build: 'abc123', ...(entorno === undefined ? {} : { entorno }) });
    assert.equal(r.ok, false, JSON.stringify(entorno));
    assert.deepEqual(r.problemas, ['el bundle de validacion necesita el entorno para el que se compila (por ejemplo staging): sin él la evidencia no dice dónde se probó.'], JSON.stringify(entorno));
    assert.equal('bundle' in r, false);
  }
  // Ayuda no lo necesita, y se ignora si se da.
  assert.equal(construirBundle(dir, { modo: 'ayuda' }).ok, true);
});

test('S10: las misiones que `preparar` ofrece salen de los journeys del bundle sin necesitar un entorno', () => {
  const dir = copiarEjemplo();
  const r = construirJourneys(dir, { modo: 'validacion' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.journeys.map((j) => j.id), ['J-01']);
  assert.equal(r.journeys[0].huella, construirBundle(dir, { modo: 'validacion', entorno: 'staging' }).bundle.journeys[0].huella);
});
