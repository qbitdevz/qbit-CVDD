// Fuente de reglas (odd/tasks/cvdd-fuente.md, S1-S7): `fuente` de cvdd.yaml con dos modos, bcdd y propia.
// Todo pasa por la CLI real, salvo el cargador de la fuente, que es la pieza que comparten lint y sellar.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sello, sellosDeRN } from '../skills/cvdd/scripts/lib/sello.mjs';
import { cargarConfig } from '../skills/cvdd/scripts/lib/journey.mjs';
import { cargarFuente } from '../skills/cvdd/scripts/lib/fuente.mjs';
import {
  ANCLAS, CABECERA, CABECERA_PROPIA, AVISO_PROPUESTO_PROPIA, CONFIG, CONFIG_PROPIA, CONTRATO, JOURNEY, JOURNEY_PROPIA, RAIZ, REGLAS,
  configCon, cvdd, html, leer, limpiar, lint, proyecto, proyectoPropio, salida, sellar,
} from './helpers.mjs';

afterEach(limpiar);

const reemplazar = (texto, de, a) => {
  assert.ok(texto.includes(de), `el fixture no contiene «${de}»`);
  return texto.replace(de, a);
};

// Salida del lint cuando cvdd.yaml no se puede usar: sin encabezado de contrato.
const soloConfig = (...errores) =>
  `CVDD lint\n${errores.map((e) => `✖ cvdd/cvdd.yaml: ${e}\n`).join('')}\n${errores.length} ${errores.length === 1 ? 'error' : 'errores'}, 0 advertencias.\n`;

const salidaPropia = (o = {}) => salida({ cabecera: CABECERA_PROPIA, avisos: [AVISO_PROPUESTO_PROPIA], ...o });

function esperar(r, { code, stdout }) {
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, stdout);
  assert.equal(r.code, code);
}

const CONTRATO_BCDD = 'fuente: { tipo: bcdd, contrato: bcdd/contrato.md }\n';
const PROPIA = 'fuente: { tipo: propia, reglas: cvdd/reglas.md }\n';

describe('S1 · fuente de cvdd.yaml', () => {
  test('fuente en línea con tipo bcdd y contrato: es el modo actual', () => {
    esperar(lint(proyecto({ config: configCon(CONTRATO_BCDD) })), { code: 0, stdout: salida() });
  });

  test('fuente en bloque con tipo bcdd', () => {
    const config = configCon('fuente:\n  tipo: bcdd\n  contrato: bcdd/contrato.md\n');
    esperar(lint(proyecto({ config })), { code: 0, stdout: salida() });
  });

  test('fuente en línea con tipo propia y reglas: es el modo aislado', () => {
    esperar(lint(proyectoPropio()), { code: 0, stdout: salidaPropia() });
  });

  test('fuente en bloque con tipo propia', () => {
    const config = configCon('fuente:\n  tipo: propia\n  reglas: cvdd/reglas.md\n');
    esperar(lint(proyectoPropio({ config })), { code: 0, stdout: salidaPropia() });
  });

  test('sin fuente (ni el contrato suelto) es un error: nada se detecta por magia', () => {
    esperar(lint(proyecto({ config: configCon('') })), {
      code: 1,
      stdout: soloConfig('falta el campo «fuente» en cvdd.yaml: usá «fuente: { tipo: bcdd, contrato: bcdd/contrato.md }» o «fuente: { tipo: propia, reglas: cvdd/reglas.md }».'),
    });
  });

  test('con bcdd/contrato.md y cvdd/reglas.md en disco pero sin fuente, tampoco adivina', () => {
    const dir = proyecto({ config: configCon(''), extra: { 'cvdd/reglas.md': REGLAS } });
    assert.equal(lint(dir).code, 1);
    assert.match(lint(dir).stdout, /falta el campo «fuente»/);
  });

  test('la clave «contrato» suelta de la v0.1 es un error y dice dónde moverla', () => {
    esperar(lint(proyecto({ config: configCon(`contrato: bcdd/contrato.md\n${CONTRATO_BCDD}`) })), {
      code: 1,
      stdout: soloConfig('el campo «contrato» ya no va suelto en cvdd.yaml: movelo dentro de «fuente» («fuente: { tipo: bcdd, contrato: bcdd/contrato.md }»).'),
    });
  });

  test('el «contrato» suelto, sin ninguna fuente, da solo el aviso de mudanza', () => {
    esperar(lint(proyecto({ config: configCon('contrato: docs/otro.md\n') })), {
      code: 1,
      stdout: soloConfig('el campo «contrato» ya no va suelto en cvdd.yaml: movelo dentro de «fuente» («fuente: { tipo: bcdd, contrato: docs/otro.md }»).'),
    });
  });

  test('un tipo desconocido', () => {
    esperar(lint(proyecto({ config: configCon('fuente: { tipo: magica, contrato: bcdd/contrato.md }\n') })), {
      code: 1,
      stdout: soloConfig('fuente.tipo «magica» inválido (bcdd o propia).'),
    });
  });

  test('una fuente sin tipo', () => {
    esperar(lint(proyecto({ config: configCon('fuente: { contrato: bcdd/contrato.md }\n') })), {
      code: 1,
      stdout: soloConfig('falta «fuente.tipo» en cvdd.yaml (bcdd o propia).'),
    });
  });

  test('una fuente que no es un mapa', () => {
    esperar(lint(proyecto({ config: configCon('fuente: bcdd/contrato.md\n') })), {
      code: 1,
      stdout: soloConfig('el campo «fuente» de cvdd.yaml tiene que ser un mapa con «tipo» y la ruta (contrato o reglas).'),
    });
  });

  test('tipo bcdd sin contrato', () => {
    esperar(lint(proyecto({ config: configCon('fuente: { tipo: bcdd }\n') })), {
      code: 1,
      stdout: soloConfig('«fuente.tipo» es bcdd: falta «fuente.contrato» (ruta al contrato BCDD, por ejemplo bcdd/contrato.md).'),
    });
  });

  test('tipo propia sin reglas', () => {
    esperar(lint(proyectoPropio({ config: configCon('fuente: { tipo: propia }\n') })), {
      code: 1,
      stdout: soloConfig('«fuente.tipo» es propia: falta «fuente.reglas» (ruta al archivo de reglas, por ejemplo cvdd/reglas.md).'),
    });
  });

  test('tipo propia con el contrato en lugar de las reglas', () => {
    esperar(lint(proyectoPropio({ config: configCon('fuente: { tipo: propia, contrato: bcdd/contrato.md }\n') })), {
      code: 1,
      stdout: soloConfig('«fuente.tipo» es propia: falta «fuente.reglas» (ruta al archivo de reglas, por ejemplo cvdd/reglas.md).'),
    });
  });

  test('contrato y reglas a la vez, con cualquier tipo', () => {
    for (const tipo of ['bcdd', 'propia']) {
      const config = configCon(`fuente: { tipo: ${tipo}, contrato: bcdd/contrato.md, reglas: cvdd/reglas.md }\n`);
      esperar(lint(proyecto({ config, extra: { 'cvdd/reglas.md': REGLAS } })), {
        code: 1,
        stdout: soloConfig('«fuente» tiene «contrato» y «reglas» a la vez: dejá solo uno, el que corresponde a «tipo».'),
      });
    }
  });

  test('no se puede leer el contrato (bcdd) ni las reglas (propia)', () => {
    esperar(lint(proyecto({ contrato: null })), {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/cvdd.yaml: no pude leer el contrato bcdd/contrato.md.\n\n1 error, 0 advertencias.\n',
    });
    esperar(lint(proyectoPropio({ reglas: null })), {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/cvdd.yaml: no pude leer las reglas cvdd/reglas.md.\n\n1 error, 0 advertencias.\n',
    });
  });

  test('sin_mision no cambia: un motivo vacío sigue siendo un error en los dos modos', () => {
    const config = reemplazar(CONFIG_PROPIA, '  RN-03: "Se prueba a mano."', '  RN-03:');
    esperar(lint(proyectoPropio({ config })), {
      code: 1,
      stdout: salidaPropia({
        errores: ['cvdd/cvdd.yaml: sin_mision: falta el motivo de RN-03.'],
        avisos: [AVISO_PROPUESTO_PROPIA, 'cvdd/reglas.md: RN-03 está acordada y no tiene journey ni motivo en «sin_mision».'],
      }),
    });
  });

  test('el cargador de la config informa el modo y la ruta de la fuente', () => {
    const bcdd = cargarConfig(proyecto());
    assert.deepEqual(bcdd.problemas, []);
    assert.deepEqual(bcdd.config.fuente, { tipo: 'bcdd', ruta: 'bcdd/contrato.md' });
    const propia = cargarConfig(proyectoPropio());
    assert.deepEqual(propia.problemas, []);
    assert.deepEqual(propia.config.fuente, { tipo: 'propia', ruta: 'cvdd/reglas.md' });
    assert.deepEqual(propia.config.roles, ['vendedor', 'encargado']);
    assert.deepEqual(propia.config.codigo, ['app']);
    assert.equal(cargarConfig(proyecto({ config: configCon('') })).config, null);
  });
});

describe('S2 · cvdd/reglas.md', () => {
  const sinEjemplo = (t) => t.replace('| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|', '| ID | Regla | Estado | Fuente |\n|---|---|---|---|')
    .replace(/^\| (RN-\d+) \| (.*?) \| — \| /gm, '| $1 | $2 | ');

  test('el cargador devuelve la misma forma en los dos modos', () => {
    const dirB = proyecto();
    const dirP = proyectoPropio();
    const b = cargarFuente(dirB, cargarConfig(dirB).config).fuente;
    const p = cargarFuente(dirP, cargarConfig(dirP).config).fuente;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(p).sort());
    assert.equal(b.modo, 'bcdd');
    assert.equal(p.modo, 'propia');
    assert.equal(b.ruta, 'bcdd/contrato.md');
    assert.equal(p.ruta, 'cvdd/reglas.md');
    assert.equal(b.version, 2);
    assert.equal(p.version, 2);
    assert.equal(b.estado, 'aprobado');
    assert.equal(p.estado, null);
    assert.equal(b.borrador, false);
    assert.equal(p.borrador, false);
    assert.ok(b.reglas instanceof Map && p.reglas instanceof Map);
    assert.ok(b.requisitos instanceof Map && p.requisitos instanceof Map);
    assert.deepEqual([...b.reglas.keys()], [...p.reglas.keys()]);
    assert.equal(b.requisitos.size, 5);
    assert.equal(p.requisitos.size, 0);
    assert.equal(p.reglas.get('RN-06').estado, 'A confirmar');
    assert.deepEqual(p.problemas, []);
  });

  test('el cargador marca borrador solo con el estado del contrato BCDD', () => {
    const dir = proyecto({ contrato: CONTRATO.replace('estado: aprobado', 'estado: Borrador') });
    assert.equal(cargarFuente(dir, cargarConfig(dir).config).fuente.borrador, true);
  });

  test('una reglas.md válida no tiene observaciones (la columna Ejemplo es opcional)', () => {
    esperar(lint(proyectoPropio({ reglas: sinEjemplo(REGLAS) })), { code: 0, stdout: salidaPropia() });
  });

  test('las reglas se leen con las mismas reglas de tabla que el contrato: Ejemplo «—», «(a confirmar)», celdas con \\|', () => {
    const aprobado = 'Almacén Sur pide $80.000 → el pedido espera.';
    const reglas = REGLAS
      .replace('| RN-02 |', '| RN-02 |')
      .replace(/(\| RN-02 \|.*?\| )— (\| Acordada)/, `$1${aprobado} $2`)
      .replace(/(\| RN-04 \|.*?\| )— (\| Acordada)/, '$1Pide 5 y hay 3 → no se puede (a confirmar) $2');
    const dir = proyectoPropio({ reglas });
    const { fuente } = cargarFuente(dir, cargarConfig(dir).config);
    assert.equal(fuente.reglas.get('RN-01').ejemplo, undefined);
    assert.equal(fuente.reglas.get('RN-02').ejemplo, aprobado);
    assert.equal(fuente.reglas.get('RN-02').ejemploAprobado, true);
    assert.equal(fuente.reglas.get('RN-04').ejemploAprobado, false);
  });

  test('el ejemplo «(a confirmar)» de reglas.md no sirve de dato aprobado, igual que en BCDD', () => {
    const reglas = REGLAS.replace(/(\| RN-02 \|.*?\| )— (\| Acordada)/, '$1Pide $80.000 → espera (a confirmar) $2');
    const j = JOURNEY_PROPIA.replace('datos_origen: propuesto-por-agente', 'datos_origen: ejemplo-aprobado');
    esperar(lint(proyectoPropio({ reglas, journey: j })), {
      code: 1,
      stdout: salidaPropia({
        errores: ['J-01: «datos_origen» es ejemplo-aprobado, pero el ejemplo de RN-02 termina en «(a confirmar)»: el cliente todavía no lo aprobó.'],
        avisos: [],
      }),
    });
  });

  test('un ejemplo aprobado de reglas.md sirve de dato y su sello se compara aparte', () => {
    const ej = 'Almacén Sur tiene $50.000 de crédito y pide $80.000 → el pedido espera la aprobación del encargado.';
    const reglas = REGLAS.replace(/(\| RN-02 \|.*?\| )— (\| Acordada)/, `$1${ej} $2`);
    const j = JOURNEY_PROPIA.replace('datos_origen: propuesto-por-agente', 'datos_origen: ejemplo-aprobado')
      .replace('{ regla: "sha256:0d21927f8dce" }', `{ regla: "sha256:0d21927f8dce", ejemplo: "${sello(ej)}" }`);
    esperar(lint(proyectoPropio({ reglas, journey: j })), { code: 0, stdout: `${CABECERA_PROPIA}\n✔ Sin observaciones.\n` });
    const vencido = reglas.replace('$80.000', '$90.000');
    esperar(lint(proyectoPropio({ reglas: vencido, journey: j })), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA_PROPIA,
        errores: ['J-01: venció: desde que se selló cambió el ejemplo de RN-02. Revisá el journey y repetí la misión; si el cambio fue solo de redacción, una persona lo confirma con «cvdd sellar J-01».'],
        avisos: [],
      }),
    });
  });

  test('falta «cvdd-reglas: 1» en el encabezado', () => {
    for (const reglas of [reemplazar(REGLAS, 'cvdd-reglas: 1\n', ''), reemplazar(REGLAS, 'cvdd-reglas: 1', 'cvdd-reglas: 2')]) {
      esperar(lint(proyectoPropio({ reglas })), {
        code: 1,
        stdout: salidaPropia({ errores: ['cvdd/reglas.md: falta «cvdd-reglas: 1» en el encabezado del archivo.'] }),
      });
    }
  });

  test('falta «version» en el encabezado', () => {
    esperar(lint(proyectoPropio({ reglas: reemplazar(REGLAS, 'version: 2\n', '') })), {
      code: 1,
      stdout: salida({
        cabecera: 'CVDD lint · reglas cvdd/reglas.md · 1 journey',
        errores: ['cvdd/reglas.md: falta «version» (un número entero, 1 o más) en el encabezado del archivo.'],
        avisos: [AVISO_PROPUESTO_PROPIA],
      }),
    });
  });

  test('«version» que no es un entero de 1 o más', () => {
    for (const v of ['0', '1.5', 'dos', '-1']) {
      esperar(lint(proyectoPropio({ reglas: reemplazar(REGLAS, 'version: 2', `version: ${v}`) })), {
        code: 1,
        stdout: salida({
          cabecera: `CVDD lint · reglas cvdd/reglas.md v${v} · 1 journey`,
          errores: [`cvdd/reglas.md: «version» tiene que ser un número entero, 1 o más (dice «${v}»).`],
          avisos: [AVISO_PROPUESTO_PROPIA],
        }),
      });
    }
  });

  test('sin frontmatter se reportan las dos faltas', () => {
    const reglas = REGLAS.replace(/^---\n[\s\S]*?\n---\n/, '');
    esperar(lint(proyectoPropio({ reglas })), {
      code: 1,
      stdout: salida({
        cabecera: 'CVDD lint · reglas cvdd/reglas.md · 1 journey',
        errores: [
          'cvdd/reglas.md: falta «cvdd-reglas: 1» en el encabezado del archivo.',
          'cvdd/reglas.md: falta «version» (un número entero, 1 o más) en el encabezado del archivo.',
        ],
        avisos: [AVISO_PROPUESTO_PROPIA],
      }),
    });
  });

  test('falta la sección «Cambios» (único error de ese archivo; el resto se sigue revisando)', () => {
    const reglas = REGLAS.replace(/\n## Cambios[\s\S]*$/, '\n');
    esperar(lint(proyectoPropio({ reglas })), {
      code: 1,
      stdout: salidaPropia({ errores: ['cvdd/reglas.md: falta la sección «Cambios»: cada cambio de una regla deja una línea ahí.'] }),
    });
  });

  test('«Cambios» se lee con tolerancia: numerada, de otro nivel, vacía o en otro orden', () => {
    for (const cambios of ['## 5. Cambios\n\n- algo\n', '### Cambios\n', '## Cambios\n\n| Fecha | Qué |\n|---|---|\n| 2026-03-17 | RN-02 |\n', '## Cambios\n\n(todavía no hay)\n']) {
      const reglas = REGLAS.replace(/## Cambios[\s\S]*$/, cambios);
      esperar(lint(proyectoPropio({ reglas })), { code: 0, stdout: salidaPropia() });
    }
    const dir = proyectoPropio({ reglas: REGLAS.replace(/## Reglas del negocio/, '## 3. Reglas del negocio') });
    assert.equal(lint(dir).code, 0);
  });

  test('no hay tabla de reglas, o le falta una columna', () => {
    esperar(lint(proyectoPropio({ reglas: reemplazar(REGLAS, '## Reglas del negocio', '## Otra cosa') })), {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/reglas.md: no encontré la sección «reglas del negocio» en las reglas.\n\n1 error, 0 advertencias.\n',
    });
    esperar(lint(proyectoPropio({ reglas: REGLAS.replace(/\| ID \| Regla \| Ejemplo \| Estado \| Fuente \|\n\|---\|---\|---\|---\|---\|\n(\|.*\n)+/, '') })), {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/reglas.md: la sección «reglas del negocio» no tiene una tabla.\n\n1 error, 0 advertencias.\n',
    });
    esperar(lint(proyectoPropio({ reglas: reemplazar(REGLAS, '| Estado |', '| Situación |') })), {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/reglas.md: la tabla de «Reglas del negocio» no tiene la columna «estado».\n\n1 error, 0 advertencias.\n',
    });
  });

  test('un estado que no es Acordada, A confirmar ni Descartada es un error', () => {
    esperar(lint(proyectoPropio({ reglas: reemplazar(REGLAS, '| A confirmar | equipo |', '| Pendiente | equipo |') })), {
      code: 1,
      stdout: salidaPropia({ errores: ['cvdd/reglas.md: RN-06 tiene el estado «Pendiente»; los estados son Acordada, A confirmar o Descartada.'] }),
    });
  });

  test('los estados se leen sin importar mayúsculas ni tildes', () => {
    esperar(lint(proyectoPropio({ reglas: reemplazar(REGLAS, '| A confirmar | equipo |', '| a CONFIRMAR | equipo |') })), { code: 0, stdout: salidaPropia() });
  });
});

describe('S3 · REQ opcional solo en modo propio', () => {
  test('en modo bcdd, «contrato.req» sigue siendo obligatorio', () => {
    esperar(lint(proyecto({ journey: JOURNEY_PROPIA })), {
      code: 1,
      stdout: salida({ errores: ['J-01: falta «contrato.req» (por ejemplo REQ-03).'] }),
    });
  });

  test('en modo propio, el journey sin req es válido', () => {
    esperar(lint(proyectoPropio({ journey: JOURNEY_PROPIA })), { code: 0, stdout: salidaPropia() });
  });

  test('en modo propio, citar un REQ es un error (no hay requisitos)', () => {
    esperar(lint(proyectoPropio({ journey: JOURNEY })), {
      code: 1,
      stdout: salidaPropia({ errores: ['J-01: cita REQ-03, pero las reglas propias no tienen requisitos: sacá «contrato.req» del journey.'] }),
    });
  });

  test('en modo propio, cualquier req es un error, aunque no tenga el formato de un REQ', () => {
    const j = reemplazar(JOURNEY_PROPIA, '  rn: [RN-02]', '  req: lo-que-sea\n  rn: [RN-02]');
    esperar(lint(proyectoPropio({ journey: j })), {
      code: 1,
      stdout: salidaPropia({ errores: ['J-01: cita lo-que-sea, pero las reglas propias no tienen requisitos: sacá «contrato.req» del journey.'] }),
    });
  });

  test('en modo bcdd, citar un REQ que no existe sigue siendo el mismo error', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'req: REQ-03', 'req: REQ-99') })), {
      code: 1,
      stdout: salida({ errores: ['J-01: cita REQ-99, que no existe en el contrato.'] }),
    });
  });
});

describe('S4 · el bloque «contrato» del journey no cambia de nombre ni de forma', () => {
  test('en los dos modos faltan los mismos campos con los mismos mensajes (salvo el req)', () => {
    for (const [dir, cab, avisos] of [
      [(j) => proyecto({ journey: j }), CABECERA, undefined],
      [(j) => proyectoPropio({ journey: j }), CABECERA_PROPIA, [AVISO_PROPUESTO_PROPIA]],
    ]) {
      const base = cab === CABECERA ? JOURNEY : JOURNEY_PROPIA;
      const sinVersion = reemplazar(base, '  version: 2\n', '');
      const salidaEsperada = (errores) => salida({ cabecera: cab, errores, ...(avisos ? { avisos } : {}) });
      esperar(lint(dir(sinVersion)), { code: 1, stdout: salidaEsperada(['J-01: falta «contrato.version» (número).']) });
      const sinRn = reemplazar(base, '  rn: [RN-02]\n', '');
      const r = lint(dir(sinRn));
      assert.equal(r.code, 1);
      assert.match(r.stdout, /✖ J-01: falta «contrato\.rn» \(lista de reglas, por ejemplo \[RN-02\]\)\./);
    }
  });

  test('sin el bloque «contrato» el mensaje nombra solo lo que cada modo pide', () => {
    const sinBloque = (t) => t.replace(/contrato:\n  version: 2\n(  req: REQ-03\n)?  rn: \[RN-02\]\n/, '');
    const b = lint(proyecto({ journey: sinBloque(JOURNEY) }));
    assert.match(b.stdout, /✖ J-01: falta el campo «contrato» con version, req y rn\./);
    const p = lint(proyectoPropio({ journey: sinBloque(JOURNEY_PROPIA) }));
    assert.match(p.stdout, /✖ J-01: falta el campo «contrato» con version y rn\./);
  });

  test('el journey del modo propio conserva el bloque «contrato» (version y rn)', () => {
    assert.match(JOURNEY_PROPIA, /^contrato:\n  version: 2\n  rn: \[RN-02\]\n/m);
  });
});

describe('S5 · mismo sello en los dos modos', () => {
  const REGLA_02 = 'Cuando un pedido hace que el comprador supere su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza.';

  test('el mismo texto de RN da el mismo sello desde un contrato BCDD y desde reglas.md', () => {
    const dirB = proyecto();
    const dirP = proyectoPropio();
    const b = cargarFuente(dirB, cargarConfig(dirB).config).fuente.reglas.get('RN-02');
    const p = cargarFuente(dirP, cargarConfig(dirP).config).fuente.reglas.get('RN-02');
    assert.equal(b.regla, REGLA_02);
    assert.equal(p.regla, REGLA_02);
    assert.deepEqual(sellosDeRN(b), sellosDeRN(p));
    assert.equal(sellosDeRN(p).regla, 'sha256:0d21927f8dce');
  });

  test('el ejemplo también se sella igual en los dos modos', () => {
    const ej = 'Almacén Sur pide $80.000 → el pedido espera.';
    const contrato = CONTRATO.replace('| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|')
      .replace(/^\| (RN-\d+) \| (.*?) \| (Acordada|A confirmar) \|/gm, (_, id, regla, estado) => `| ${id} | ${regla} | ${id === 'RN-02' ? ej : '—'} | ${estado} |`);
    const reglas = REGLAS.replace(/(\| RN-02 \|.*?\| )— (\| Acordada)/, `$1${ej} $2`);
    const dirB = proyecto({ contrato });
    const dirP = proyectoPropio({ reglas });
    const b = cargarFuente(dirB, cargarConfig(dirB).config).fuente.reglas.get('RN-02');
    const p = cargarFuente(dirP, cargarConfig(dirP).config).fuente.reglas.get('RN-02');
    assert.deepEqual(sellosDeRN(b), sellosDeRN(p));
    assert.equal(sellosDeRN(p).ejemplo, sello(ej));
  });

  test('el mismo sello del journey vale en los dos modos: cambiar de modo no vence nada', () => {
    esperar(lint(proyecto()), { code: 0, stdout: salida() });
    esperar(lint(proyectoPropio()), { code: 0, stdout: salidaPropia() });
    // Con la regla retocada solo de redacción (tildes, mayúsculas, espacios) tampoco vence.
    const retocada = REGLAS.replace(REGLA_02, REGLA_02.replace('Cuando', 'CUANDO').replace('límite', 'limite').replace('queda frenado', 'queda   frenado'));
    esperar(lint(proyectoPropio({ reglas: retocada })), { code: 0, stdout: salidaPropia() });
  });

  test('si el texto cambia en reglas.md el journey vence, con el mismo mensaje que en BCDD', () => {
    const reglas = REGLAS.replace('supere su límite', 'alcance su límite');
    esperar(lint(proyectoPropio({ reglas })), {
      code: 1,
      stdout: salidaPropia({
        errores: ['J-01: venció: desde que se selló cambió la regla RN-02. Revisá el journey y repetí la misión; si el cambio fue solo de redacción, una persona lo confirma con «cvdd sellar J-01».'],
        avisos: [AVISO_PROPUESTO_PROPIA],
      }),
    });
  });
});

describe('S6 · cobertura y avisos en modo propio', () => {
  test('una RN acordada sin journey ni motivo en sin_mision avisa, una por una', () => {
    const config = reemplazar(reemplazar(CONFIG_PROPIA, '  RN-03: "Se prueba a mano."\n', ''), '  RN-05: "Se prueba a mano."\n', '');
    esperar(lint(proyectoPropio({ config })), {
      code: 0,
      stdout: salidaPropia({
        avisos: [
          AVISO_PROPUESTO_PROPIA,
          'cvdd/reglas.md: RN-03 está acordada y no tiene journey ni motivo en «sin_mision».',
          'cvdd/reglas.md: RN-05 está acordada y no tiene journey ni motivo en «sin_mision».',
        ],
      }),
    });
  });

  test('sin requisitos no hace falta «pantalla»: avisa aunque ningún REQ nombre la regla', () => {
    // RN-04 no está en ningún REQ porque en modo propio no hay REQ.
    const config = reemplazar(CONFIG_PROPIA, '  RN-04: "Se prueba a mano."\n', '');
    const r = lint(proyectoPropio({ config }));
    assert.match(r.stdout, /! cvdd\/reglas\.md: RN-04 está acordada y no tiene journey ni motivo en «sin_mision»\./);
    assert.equal(r.code, 0);
  });

  test('una RN «A confirmar» o «Descartada» sin journey no avisa', () => {
    const reglas = reemplazar(REGLAS, '| RN-06 | Un pedido ya despachado no se modifica; se corrige con un pedido nuevo. | — | A confirmar |', '| RN-06 | Un pedido ya despachado no se modifica; se corrige con un pedido nuevo. | — | Descartada |');
    esperar(lint(proyectoPropio({ reglas })), { code: 0, stdout: salidaPropia() });
  });

  test('una RN citada por un journey o con motivo no avisa', () => {
    esperar(lint(proyectoPropio()), { code: 0, stdout: salidaPropia() });
  });

  test('el aviso de borrador es solo del modo bcdd: reglas.md no tiene estado de contrato', () => {
    const reglas = reemplazar(REGLAS, 'version: 2\n', 'version: 2\nestado: borrador\n');
    esperar(lint(proyectoPropio({ reglas })), { code: 0, stdout: salidaPropia() });
    // y en bcdd sigue avisando
    const dir = proyecto({ contrato: CONTRATO.replace('estado: aprobado', 'estado: borrador'), config: configCon(CONTRATO_BCDD) });
    assert.match(lint(dir).stdout, /! bcdd\/contrato\.md: El contrato está en borrador: no ofrecer misiones al cliente todavía\./);
  });

  test('en modo bcdd el aviso de cobertura sigue pidiendo pantalla (REQ activo)', () => {
    const contrato = CONTRATO.replace('| RN-05, RN-06 |', '| RN-06 |');
    const config = reemplazar(CONFIG, '  RN-05: "Se prueba a mano."\n', '');
    esperar(lint(proyecto({ contrato, config })), { code: 0, stdout: salida() });
  });

  test('citar una RN que no existe, o «A confirmar» o «Descartada», es un error con «las reglas»', () => {
    const j = JOURNEY_PROPIA.replace('rn: [RN-02]', 'rn: [RN-02, RN-06, RN-99]').replace(
      '  RN-02: { regla: "sha256:0d21927f8dce" }',
      '  RN-02: { regla: "sha256:0d21927f8dce" }\n  RN-06: { regla: "sha256:000000000000" }\n  RN-99: { regla: "sha256:000000000000" }',
    );
    esperar(lint(proyectoPropio({ journey: j })), {
      code: 1,
      stdout: salidaPropia({
        errores: [
          'J-01: cita RN-06, que está «A confirmar» en las reglas; solo las reglas acordadas o vigentes llevan misión.',
          'J-01: cita RN-99, que no existe en las reglas.',
        ],
      }),
    });
  });

  test('siguen valiendo las anclas, los textos, la comprobación y los datos del ejemplo', () => {
    const app = html(ANCLAS.filter((a) => a !== 'sel-comprador'));
    esperar(lint(proyectoPropio({ app })), {
      code: 1,
      stdout: salidaPropia({ errores: ['J-01, paso 2: el ancla «sel-comprador» no aparece como data-cvdd-id en el código (app).'] }),
    });
    const jerga = reemplazar(JOURNEY_PROPIA, 'Tocá «Nuevo pedido» para empezar.', 'Llamá al endpoint de pedidos.');
    esperar(lint(proyectoPropio({ journey: jerga })), {
      code: 1,
      stdout: salidaPropia({ errores: ['J-01, paso 1: «dice» usa jerga técnica («endpoint»).'] }),
    });
    const sinComprobacion = JOURNEY_PROPIA.replace(/comprobacion:[\s\S]*$/, '');
    esperar(lint(proyectoPropio({ journey: sinComprobacion })), {
      code: 1,
      stdout: salidaPropia({ errores: ['J-01: falta «comprobacion» (cómo se verifica el resultado en pantalla).'] }),
    });
    const sinEj = JOURNEY_PROPIA.replace('datos_origen: propuesto-por-agente', 'datos_origen: ejemplo-aprobado');
    esperar(lint(proyectoPropio({ journey: sinEj })), {
      code: 1,
      stdout: salidaPropia({
        errores: ['J-01: «datos_origen» es ejemplo-aprobado, pero ninguna de las reglas que cita tiene un ejemplo en las reglas.'],
        avisos: [],
      }),
    });
  });
});

describe('cvdd sellar en modo propio', () => {
  const RUTA = 'cvdd/journeys/vendedor/J-01.yaml';
  const NUEVA = 'Cuando un pedido hace que el comprador alcance su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza.';
  const reglasCambiadas = () => REGLAS.replace(/Cuando un pedido .*? lo rechaza\./, NUEVA);

  test('sella un journey vencido por un cambio en reglas.md y deja el lint en verde', () => {
    const dir = proyectoPropio({ reglas: reglasCambiadas() });
    assert.equal(lint(dir).code, 1);
    const r = sellar('J-01', dir);
    assert.equal(r.stderr, '');
    assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: sha256:0d21927f8dce → ${sello(NUEVA)}).\n`);
    assert.equal(r.code, 0);
    assert.equal(leer(dir, RUTA), JOURNEY_PROPIA.replace('sha256:0d21927f8dce', sello(NUEVA)));
    assert.equal(lint(dir).code, 0);
  });

  test('con el sello al día no toca nada', () => {
    const dir = proyectoPropio();
    const r = sellar('J-01', dir);
    assert.equal(r.stdout, 'J-01: el sello ya está al día; no se cambió nada.\n');
    assert.equal(r.code, 0);
    assert.equal(leer(dir, RUTA), JOURNEY_PROPIA);
  });

  test('una RN que ya no está en reglas.md dice «las reglas»', () => {
    const dir = proyectoPropio({ reglas: REGLAS.replace(/^\| RN-02 \|.*\n/m, '') });
    const r = sellar('J-01', dir);
    assert.equal(r.code, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'J-01 cita RN-02, que no existe en las reglas: no puedo sellarlo.\n');
  });

  test('si no se puede leer reglas.md, lo dice', () => {
    const r = sellar('J-01', proyectoPropio({ reglas: null }));
    assert.equal(r.code, 1);
    assert.equal(r.stderr, 'cvdd/cvdd.yaml: no pude leer las reglas cvdd/reglas.md.\n');
  });

  test('con una fuente inválida en cvdd.yaml sellar sale con 1 y explica por qué', () => {
    const r = sellar('J-01', proyecto({ config: configCon('') }));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /^cvdd\/cvdd\.yaml: falta el campo «fuente» en cvdd\.yaml/);
  });
});

describe('ejemplos/solo-reglas', () => {
  const dir = join(RAIZ, 'ejemplos', 'solo-reglas');

  test('el lint del ejemplo aislado no tiene errores ni advertencias', () => {
    const r = cvdd(['lint', dir], RAIZ);
    assert.equal(r.stderr, '');
    assert.equal(r.stdout, 'CVDD lint · reglas cvdd/reglas.md v1 · 1 journey\n✔ Sin observaciones.\n');
    assert.equal(r.code, 0);
  });

  test('su journey solo cita RN, con el bloque «contrato» de siempre', () => {
    const j = readFileSync(join(dir, 'cvdd', 'journeys', 'cajero', 'J-01.yaml'), 'utf8');
    assert.match(j, /^contrato:\n  version: 1\n  rn: \[RN-01\]/m);
    assert.doesNotMatch(j, /REQ-/);
  });

  test('su sello está al día', () => {
    const r = cvdd(['sellar', 'J-01', dir], RAIZ);
    assert.equal(r.stdout, 'J-01: el sello ya está al día; no se cambió nada.\n');
    assert.equal(r.code, 0);
  });

  test('el ejemplo de distribuidora-norte usa fuente bcdd', () => {
    const c = readFileSync(join(RAIZ, 'ejemplos', 'distribuidora-norte', 'cvdd', 'cvdd.yaml'), 'utf8');
    assert.match(c, /^fuente: \{ tipo: bcdd, contrato: bcdd\/contrato\.md \}/m);
    assert.doesNotMatch(c, /^contrato:/m);
  });

  test('S8: la siembra y la config de Playwright del ejemplo viven en cvdd/, y cvdd.yaml apunta a la siembra', () => {
    const norte = join(RAIZ, 'ejemplos', 'distribuidora-norte');
    assert.ok(existsSync(join(norte, 'cvdd', 'siembra.mjs')));
    assert.ok(existsSync(join(norte, 'cvdd', 'playwright.config.mjs')));
    assert.ok(!existsSync(join(norte, 'app', 'siembra.mjs')));
    assert.ok(!existsSync(join(norte, 'playwright.config.mjs')));
    assert.match(readFileSync(join(norte, 'cvdd', 'cvdd.yaml'), 'utf8'), /^siembra: cvdd\/siembra\.mjs/m);
  });

  test('S8: SKILL.md prohíbe escribir fuera de cvdd/ y de las anclas', () => {
    const skill = readFileSync(join(RAIZ, 'skills', 'cvdd', 'SKILL.md'), 'utf8');
    assert.ok(skill.includes('Escribí solo en `cvdd/` y en las anclas `data-cvdd-id` de la interfaz. Nunca toques `bcdd/`, `odd/`, `AGENTS.md`, `CLAUDE.md` ni configuración de otras herramientas.'));
  });
});
