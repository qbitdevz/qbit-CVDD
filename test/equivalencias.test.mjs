// Equivalencia de ID de BCDD 0.6.0 (docs/cvdd.md §6.3): un contrato dividido por módulo, ID viejos del journey,
// con la tabla de formato fijo («## Equivalencias de ID», «ID anterior | ID nuevo»), sin encadenar y con la primera fila ganando.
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

// ---------- Formato fijo de la tabla (BCDD 0.6.0, references/redaccion.md «Proyectos grandes») ----------
const TABLA = INDICE.slice(INDICE.indexOf('| ID anterior | ID nuevo |'));
const ERROR_TABLA = 'bcdd/contrato.md: la tabla «Equivalencias de ID» no cumple el formato fijo de BCDD 0.6.0 y CVDD ignora lo que no entiende: corregila con el lint de BCDD (scripts/lint.mjs).';
const AVISOS_UNO = [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), AVISO_PROPUESTO];
const SIN_RESOLVER = ['J-01: cita REQ-03, que no existe en el contrato.', 'J-01: cita RN-02, que no existe en el contrato.'];
const AVISOS_SIN_RESOLVER = [AVISO_PROPUESTO, 'bcdd/contrato.md: VEN-RN-01 está acordada y no tiene journey ni motivo en «sin_mision».', 'bcdd/contrato.md: VEN-RN-02 está acordada y no tiene journey ni motivo en «sin_mision».'];
const conTabla = (tabla, titulo = '## Equivalencias de ID') => INDICE.replace('## Equivalencias de ID', titulo).replace(TABLA, tabla);

describe('formato fijo de la tabla de equivalencias', () => {
  test('el título y las columnas en inglés («## ID equivalences», «Previous ID | New ID») se leen igual (exit 0)', () => {
    const indice = conTabla(TABLA.replace('| ID anterior | ID nuevo |', '| Previous ID | New ID |'), '## ID equivalences');
    esperar(lint(dividido({ indice })), { code: 0, stdout: salida({ cabecera: CABECERA, avisos: AVISOS_UNO }) });
  });

  test('el título numerado, las columnas en mayúsculas y los ID entre comillas invertidas se leen igual', () => {
    const indice = conTabla(TABLA.replace('| ID anterior | ID nuevo |', '| ID  ANTERIOR | Id Nuevo |').replace(/\| (REQ-03|RN-0\d) \| (VEN-[A-Z]+-0\d) \|/g, '| `$1` | `$2` |'), '## 3. Equivalencias de ID');
    esperar(lint(dividido({ indice })), { code: 0, stdout: salida({ cabecera: CABECERA, avisos: AVISOS_UNO }) });
  });

  test('los nombres tolerantes de antes («ID viejo | ID nuevo») ya no se aceptan: un error y el ID viejo no se resuelve (exit 1)', () => {
    const indice = conTabla(TABLA.replace('| ID anterior | ID nuevo |', '| ID viejo | ID nuevo |'));
    esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: [ERROR_TABLA, ...SIN_RESOLVER], avisos: AVISOS_SIN_RESOLVER }) });
  });

  test('«Antes | Ahora» tampoco se acepta', () => {
    const indice = conTabla(TABLA.replace('| ID anterior | ID nuevo |', '| Antes | Ahora |'));
    esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: [ERROR_TABLA, ...SIN_RESOLVER], avisos: AVISOS_SIN_RESOLVER }) });
  });

  test('una tabla con las columnas correctas bajo otro título no es la tabla de equivalencias: no se lee y no hay error', () => {
    const indice = conTabla(TABLA, '## Cambios de ID');
    esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: SIN_RESOLVER, avisos: AVISOS_SIN_RESOLVER }) });
  });

  test('una sección «Equivalencias de ID» sin tabla es un error', () => {
    const indice = conTabla('Todavía no hay equivalencias.\n');
    esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: [ERROR_TABLA, ...SIN_RESOLVER], avisos: AVISOS_SIN_RESOLVER }) });
  });

  test('una tabla dentro de un bloque de código no se lee: la sección queda sin tabla (error)', () => {
    const indice = conTabla('```markdown\n' + TABLA + '```\n');
    esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: [ERROR_TABLA, ...SIN_RESOLVER], avisos: AVISOS_SIN_RESOLVER }) });
  });
});

describe('resolución como BCDD 0.6.0: sin encadenar y gana la primera fila', () => {
  const journeyCon = (id) => JOURNEY.replace('rn: [RN-02]', `rn: [RN-02, ${id}]`).replace(
    '  RN-02: { regla: "sha256:0d21927f8dce" }',
    `  RN-02: { regla: "sha256:0d21927f8dce" }\n  ${id}: { regla: "sha256:0d21927f8dce" }`,
  );

  test('A→B y B→C no hacen A→C: A no existe, B sí se resuelve', () => {
    const indice = conTabla(TABLA.trimEnd() + '\n| RN-90 | RN-91 |\n| RN-91 | VEN-RN-02 |\n');
    esperar(lint(dividido({ indice, journey: journeyCon('RN-90') })), {
      code: 1,
      stdout: salida({ cabecera: CABECERA, errores: ['J-01: cita RN-90, que no existe en el contrato.'], avisos: AVISOS_UNO }),
    });
    esperar(lint(dividido({ indice, journey: journeyCon('RN-91') })), {
      code: 0,
      stdout: salida({ cabecera: CABECERA, avisos: [avisoRn('REQ-03', 'VEN-REQ-03'), avisoRn('RN-02', 'VEN-RN-02'), avisoRn('RN-91', 'VEN-RN-02'), AVISO_PROPUESTO] }),
    });
  });

  test('un ID anterior repetido es un error y gana la primera fila', () => {
    const indice = conTabla(TABLA.replace('| RN-02 | VEN-RN-02 |', '| RN-02 | VEN-RN-02 |\n| RN-02 | VEN-RN-01 |'));
    esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: [ERROR_TABLA], avisos: AVISOS_UNO }) });
  });

  test('con las filas repetidas al revés gana la que va primero (VEN-RN-01)', () => {
    const indice = conTabla(TABLA.replace('| RN-02 | VEN-RN-02 |', '| RN-02 | VEN-RN-01 |\n| RN-02 | VEN-RN-02 |'));
    const r = lint(dividido({ indice }));
    assert.equal(r.stderr, '');
    assert.ok(r.stdout.includes(avisoRn('RN-02', 'VEN-RN-01')), r.stdout);
    assert.ok(!r.stdout.includes(avisoRn('RN-02', 'VEN-RN-02')), r.stdout);
    assert.ok(r.stdout.includes(ERROR_TABLA), r.stdout);
    assert.equal(r.code, 1);
  });
});

describe('una tabla mal formada es un solo error que remite al lint de BCDD; las filas válidas se siguen usando', () => {
  const casos = {
    'una regla que pasa a un requisito': '| RN-98 | VEN-REQ-01 |',
    'un requisito que pasa a una regla': '| REQ-98 | VEN-RN-01 |',
    'un ID anterior igual al nuevo': '| RN-98 | RN-98 |',
    'una celda que no es un ID (anterior)': '| la regla vieja | VEN-RN-01 |',
    'una celda que no es un ID (nuevo)': '| RN-98 | — |',
    'una celda vacía': '| RN-98 |  |',
  };
  for (const [nombre, fila] of Object.entries(casos)) {
    test(nombre, () => {
      const indice = conTabla(TABLA.trimEnd() + `\n${fila}\n`);
      esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: [ERROR_TABLA], avisos: AVISOS_UNO }) });
    });
  }

  test('varias filas malas siguen siendo un solo error', () => {
    const indice = conTabla(TABLA.trimEnd() + `\n${Object.values(casos).join('\n')}\n`);
    esperar(lint(dividido({ indice })), { code: 1, stdout: salida({ cabecera: CABECERA, errores: [ERROR_TABLA], avisos: AVISOS_UNO }) });
  });

  test('un contrato de un solo archivo sin tabla no tiene este error', () => {
    esperar(lint(proyecto()), { code: 0, stdout: salida() });
  });
});

describe('«sin_mision» con el ID anterior', () => {
  test('el motivo escrito con RN-01 vale para VEN-RN-01 aunque ningún journey la cite (sin aviso, exit 0)', () => {
    assert.ok(CONFIG.includes('  RN-01: "El límite lo fija Administración."'));
    esperar(lint(dividido()), { code: 0, stdout: salida({ cabecera: CABECERA, avisos: AVISOS_UNO }) });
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
