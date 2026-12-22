// validarJourney devuelve el lugar del problema como dato (S2), sin obligar a leerlo del texto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml } from '../skills/cvdd/scripts/lib/yaml.mjs';
import { textoProblema, validarJourney } from '../skills/cvdd/scripts/lib/journey.mjs';
import { JOURNEY } from './helpers.mjs';

const ROLES = ['vendedor', 'encargado'];
const base = () => parseYaml(JOURNEY);
const validar = (data) => validarJourney(data, ROLES, 'bcdd').problemas;

test('S2: un journey válido no tiene problemas', () => {
  assert.deepEqual(validar(base()), []);
});

test('S2: un problema de un paso trae «donde» («paso N») y el mensaje sin el lugar', () => {
  const data = base();
  delete data.pasos[1].valor;
  assert.deepEqual(validar(data), [
    { codigo: 'forma', donde: 'paso 2', mensaje: 'falta «valor» (obligatorio con evento cambio)' },
  ]);
});

test('S2: cada tipo de problema de paso y de comprobación trae su «donde»', () => {
  const data = base();
  data.pasos[0] = 'texto';
  data.pasos[1] = { evento: 'zzz' };
  data.comprobacion[0] = { ancla: 'x' };
  data.comprobacion[1] = {};
  assert.deepEqual(
    validar(data).map((p) => [p.donde, p.mensaje]),
    [
      ['paso 1', 'tiene que ser un mapa con ancla, dice y evento'],
      ['paso 2', 'falta «ancla»'],
      ['paso 2', 'falta «dice»'],
      ['paso 2', 'evento «zzz» inválido (click, cambio, visible)'],
      ['comprobacion 1', 'falta «contiene» o «no_contiene»'],
      ['comprobacion 2', 'falta «ancla»'],
    ],
  );
});

test('S2: los problemas del journey entero no traen «donde»', () => {
  const data = base();
  delete data.espera;
  data.id = 'J1';
  const problemas = validar(data);
  assert.ok(problemas.length >= 2);
  for (const p of problemas) assert.equal(Object.hasOwn(p, 'donde'), false, p.mensaje);
});

test('S2: un mensaje de journey que se parece a un lugar no se confunde con uno', () => {
  const data = base();
  data.datos_origen = 'paso 3: raro';
  const [p] = validar(data);
  assert.equal(p.donde, undefined);
  assert.equal(p.mensaje, 'datos_origen «paso 3: raro» inválido (ejemplo-aprobado o propuesto-por-agente)');
});

test('S2: textoProblema vuelve a juntar el lugar y el mensaje para quien muestra el texto crudo', () => {
  assert.equal(textoProblema({ codigo: 'forma', donde: 'paso 2', mensaje: 'falta «ancla»' }), 'paso 2: falta «ancla»');
  assert.equal(textoProblema({ codigo: 'forma', mensaje: 'falta el campo «espera»' }), 'falta el campo «espera»');
});
