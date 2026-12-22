// El runner de Playwright lee la config con `cargarConfig` y los journeys con `cargarJourneys`; tienen que
// seguir andando con la fuente propia (cvdd/reglas.md, sin requisitos) igual que con la de BCDD.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, cargarJourneys } from '../../scripts/lib/journey.mjs';
import { citaContrato, mensajeComprobacion, tituloTest, traducirJourney } from '../../scripts/playwright/traducir.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const SOLO = join(AQUI, '../../../../ejemplos/solo-reglas');
const BCDD = join(AQUI, 'fixtures/distribuidora-norte');

test('cargarConfig lee una fuente propia: tipo, ruta, roles y carpeta de código', () => {
  const { config, problemas } = cargarConfig(SOLO);
  assert.deepEqual(problemas, []);
  assert.deepEqual(config.fuente, { tipo: 'propia', ruta: 'cvdd/reglas.md' });
  assert.deepEqual(config.roles, ['cajero']);
  assert.deepEqual(config.codigo, ['app']);
  assert.deepEqual(Object.keys(config.sin_mision), ['RN-02']);
});

test('cargarConfig sigue leyendo la fuente bcdd del fixture del runner', () => {
  const { config, problemas } = cargarConfig(BCDD);
  assert.deepEqual(problemas, []);
  assert.deepEqual(config.fuente, { tipo: 'bcdd', ruta: 'bcdd/contrato.md' });
});

test('el journey del modo propio es válido sin req y se traduce a un plan sin REQ', () => {
  const { config } = cargarConfig(SOLO);
  const [entrada] = cargarJourneys(SOLO, config);
  assert.deepEqual(entrada.problemas, []);
  const plan = traducirJourney(entrada.journey);
  assert.equal(plan.id, 'J-01');
  assert.equal(plan.req, undefined);
  assert.deepEqual(plan.rn, ['RN-01']);
  assert.equal(plan.version, 1);
  assert.equal(plan.cita, 'RN-01');
  assert.equal(plan.titulo, 'J-01 · Una compra grande lleva descuento · RN-01');
  assert.equal(citaContrato(entrada.journey), 'RN-01');
  assert.equal(tituloTest(entrada.journey), plan.titulo);
  assert.match(mensajeComprobacion(plan, plan.comprobaciones[0]), /RN-01/);
});

test('en modo bcdd el plan sigue citando el REQ y las RN', () => {
  const { config } = cargarConfig(BCDD);
  assert.equal(config.fuente.tipo, 'bcdd');
  const [entrada] = cargarJourneys(BCDD, config);
  assert.deepEqual(entrada.problemas, []);
  assert.equal(traducirJourney(entrada.journey).cita, 'REQ-03 · RN-02');
});

test('sin una fuente usable no hay config (el runner la informa como error de configuración)', () => {
  const dir = join(AQUI, 'fixtures', 'modulos'); // sin cvdd/cvdd.yaml
  const { config, problemas } = cargarConfig(dir);
  assert.equal(config, null);
  assert.equal(problemas[0].archivo, 'cvdd/cvdd.yaml');
});
