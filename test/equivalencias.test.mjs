// Equivalencia de ID de BCDD 0.5 (docs/cvdd.md §6.3): un contrato dividido por módulo, ID viejos del journey.
// Siempre a través de la CLI real, con el contrato dividido de test/fixtures/dividido/.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sello } from '../skills/cvdd/scripts/lib/sello.mjs';
import {
  CONFIG, JOURNEY, JOURNEY_PROPIA, REGLAS, AVISO_PROPUESTO, AVISO_PROPUESTO_PROPIA,
  CABECERA_PROPIA, leer, limpiar, lint, proyecto, proyectoPropio, salida, sellar,
} from './helpers.mjs';

afterEach(limpiar);

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'dividido', 'bcdd');
const INDICE = readFileSync(join(FIXTURE, 'contrato.md'), 'utf8');
const VENTAS = readFileSync(join(FIXTURE, 'ventas.md'), 'utf8');
const CABECERA = 'CVDD lint · contrato bcdd/contrato.md v3 (aprobado) · 1 journey';
const SELLO_RN02 = 'sha256:0d21927f8dce';
const REGLA_RN02 = 'Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza.';

const dividido = ({ indice = INDICE, ventas = VENTAS, journey = JOURNEY, config = CONFIG } = {}) =>
  proyecto({ contrato: indice, journey, config, extra: { 'bcdd/ventas.md': ventas } });

const reemplazar = (texto, de, a) => {
  assert.ok(texto.includes(de), `el fixture no contiene «${de}»`);
  return texto.replace(de, a);
};

const avisoRn = (viejo, nuevo) =>
  `J-01: cita ${viejo}, que en la tabla de equivalencias de bcdd/contrato.md pasó a ${nuevo}: actualizá el journey al ID nuevo.`;

function esperar(r, { code, stdout }) {
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, stdout);
  assert.equal(r.code, code);
}

describe('un journey con ID viejos sobre un contrato dividido', () => {
  test('se resuelve con la tabla, el sello sigue valiendo y el lint propone el ID nuevo (exit 0)', () => {
    esperar(lint(dividido()), {
      code: 0,
      stdout: salida({ cabecera: CABECERA, avisos: [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), AVISO_PROPUESTO] }),
    });
  });

  test('un journey que ya cita los ID nuevos no tiene observaciones de equivalencia', () => {
    const journey = JOURNEY.replace('req: REQ-03', 'req: VEN-REQ-03').replace('rn: [RN-02]', 'rn: [VEN-RN-02]')
      .replace('  RN-02: {', '  VEN-RN-02: {');
    esperar(lint(dividido({ journey })), { code: 0, stdout: salida({ cabecera: CABECERA }) });
  });

  test('si el texto de la regla cambió, el journey vence aunque cite el ID viejo', () => {
    const ventas = reemplazar(VENTAS, 'supere su límite', 'alcance su límite');
    esperar(lint(dividido({ ventas })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA,
        errores: ['J-01: venció: desde que se selló cambió la regla RN-02. Revisá el journey y repetí la misión; si el cambio fue solo de redacción, una persona lo confirma con «cvdd sellar J-01».'],
        avisos: [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), AVISO_PROPUESTO],
      }),
    });
  });

  test('un cambio solo de espacios, mayúsculas y tildes no vence el journey', () => {
    const ventas = reemplazar(VENTAS, 'supere su límite', 'SUPERE  su limite');
    esperar(lint(dividido({ ventas })), {
      code: 0,
      stdout: salida({ cabecera: CABECERA, avisos: [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), AVISO_PROPUESTO] }),
    });
  });

  test('la regla nueva «A confirmar» se rechaza con el ID que cita el journey', () => {
    const journey = JOURNEY.replace('rn: [RN-02]', 'rn: [RN-02, RN-06]').replace(
      '  RN-02: { regla: "sha256:0d21927f8dce" }',
      '  RN-02: { regla: "sha256:0d21927f8dce" }\n  RN-06: { regla: "sha256:000000000000" }',
    );
    esperar(lint(dividido({ journey })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA,
        errores: ['J-01: cita RN-06, que está «A confirmar» en el contrato; solo las reglas acordadas o vigentes llevan misión.'],
        avisos: [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), avisoRn('RN-06', 'VEN-RN-06'), AVISO_PROPUESTO],
      }),
    });
  });

  test('un ID ausente del contrato y de la tabla sigue siendo «no existe»', () => {
    const journey = JOURNEY.replace('rn: [RN-02]', 'rn: [RN-02, RN-99]').replace(
      '  RN-02: { regla: "sha256:0d21927f8dce" }',
      '  RN-02: { regla: "sha256:0d21927f8dce" }\n  RN-99: { regla: "sha256:000000000000" }',
    );
    esperar(lint(dividido({ journey })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA,
        errores: ['J-01: cita RN-99, que no existe en el contrato.'],
        avisos: [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), AVISO_PROPUESTO],
      }),
    });
  });

  test('un REQ ausente del contrato y de la tabla sigue siendo «no existe»', () => {
    esperar(lint(dividido({ journey: reemplazar(JOURNEY, 'req: REQ-03', 'req: REQ-99') })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA,
        errores: ['J-01: cita REQ-99, que no existe en el contrato.'],
        avisos: [avisoRn('RN-02', 'VEN-RN-02'), AVISO_PROPUESTO],
      }),
    });
  });

  test('la tabla apunta a un ID nuevo que ningún módulo tiene: sigue siendo «no existe»', () => {
    const journey = JOURNEY.replace('rn: [RN-02]', 'rn: [RN-02, RN-08]').replace(
      '  RN-02: { regla: "sha256:0d21927f8dce" }',
      '  RN-02: { regla: "sha256:0d21927f8dce" }\n  RN-08: { regla: "sha256:000000000000" }',
    );
    esperar(lint(dividido({ journey })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA,
        errores: ['J-01: cita RN-08, que no existe en el contrato.'],
        avisos: [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), AVISO_PROPUESTO],
      }),
    });
  });

  test('una regla acordada del módulo sin journey ni motivo avisa con su ID nuevo', () => {
    const config = reemplazar(CONFIG, '  RN-01: "El límite lo fija Administración."\n', '');
    esperar(lint(dividido({ config })), {
      code: 0,
      stdout: salida({
        cabecera: CABECERA,
        avisos: [
          avisoRn('REQ-03', 'VEN-REQ-03'),
          avisoRn('RN-02', 'VEN-RN-02'),
          AVISO_PROPUESTO,
          'bcdd/contrato.md: VEN-RN-01 está acordada y no tiene journey ni motivo en «sin_mision».',
        ],
      }),
    });
  });
});

describe('contrato dividido: lectura de los módulos', () => {
  test('un módulo enlazado desde el índice que no se puede leer es un error', () => {
    const r = lint(proyecto({ contrato: INDICE }));
    esperar(r, {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/cvdd.yaml: no pude leer el módulo bcdd/ventas.md.\n\n1 error, 0 advertencias.\n',
    });
  });

  test('un contrato sin sección de reglas y sin módulos enlazados sigue dando el error de siempre', () => {
    const contrato = INDICE.replace('[Ventas](ventas.md)', 'Ventas');
    esperar(lint(proyecto({ contrato })), {
      code: 1,
      stdout: 'CVDD lint\n✖ bcdd/contrato.md: no encontré la sección «reglas del negocio» en el contrato.\n\n1 error, 0 advertencias.\n',
    });
  });

  test('sin tabla de equivalencias, un ID viejo es «no existe»', () => {
    const indice = INDICE.slice(0, INDICE.indexOf('## Equivalencias de ID'));
    esperar(lint(dividido({ indice })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA,
        errores: ['J-01: cita REQ-03, que no existe en el contrato.', 'J-01: cita RN-02, que no existe en el contrato.'],
        avisos: [AVISO_PROPUESTO, 'bcdd/contrato.md: VEN-RN-01 está acordada y no tiene journey ni motivo en «sin_mision».', 'bcdd/contrato.md: VEN-RN-02 está acordada y no tiene journey ni motivo en «sin_mision».'],
      }),
    });
  });
});

describe('modo propia: no hay tabla de equivalencias', () => {
  test('una tabla en reglas.md no se lee: el ID viejo sigue siendo «no existe»', () => {
    const reglas = `${REGLAS}\n## Equivalencias de ID\n\n| ID anterior | ID nuevo |\n|---|---|\n| RN-90 | RN-02 |\n`;
    const journey = JOURNEY_PROPIA.replace('rn: [RN-02]', 'rn: [RN-90]').replace('  RN-02: {', '  RN-90: {');
    esperar(lint(proyectoPropio({ reglas, journey })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA_PROPIA,
        errores: ['J-01: cita RN-90, que no existe en las reglas.'],
        avisos: [AVISO_PROPUESTO_PROPIA, 'cvdd/reglas.md: RN-02 está acordada y no tiene journey ni motivo en «sin_mision».'],
      }),
    });
  });
});

describe('cvdd sellar con un ID viejo', () => {
  test('resuelve el ID viejo con la tabla y actualiza el sello sin cambiar la clave', () => {
    const ventas = reemplazar(VENTAS, 'supere su límite', 'alcance su límite');
    const dir = dividido({ ventas });
    const nuevo = sello(reemplazar(REGLA_RN02, 'supere su límite', 'alcance su límite'));
    const r = sellar('J-01', dir);
    assert.equal(r.stderr, '');
    assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: ${SELLO_RN02} → ${nuevo}).\n`);
    assert.equal(r.code, 0);
    assert.equal(leer(dir, 'cvdd/journeys/vendedor/J-01.yaml'), JOURNEY.replace(SELLO_RN02, nuevo));
  });
});
