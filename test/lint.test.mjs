// `cvdd lint` (docs/cvdd.md §11.3, §9): una prueba por regla, siempre a través de la CLI.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { sello } from '../skills/cvdd/scripts/lib/sello.mjs';
import {
  ANCLAS, CABECERA, CONFIG, CONTRATO, CONTRATO_EJEMPLO, JOURNEY, RAIZ,
  cvdd, html, limpiar, lint, proyecto, salida,
} from './helpers.mjs';

afterEach(limpiar);

function esperar(r, { code, stdout }) {
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, stdout);
  assert.equal(r.code, code);
}

const reemplazar = (texto, de, a) => {
  assert.ok(texto.includes(de), `el fixture no contiene «${de}»`);
  return texto.replace(de, a);
};

// Agrega la columna Ejemplo (formato BCDD 0.5) al contrato; `ejemplos` mapea RN → texto.
function conEjemplos(ejemplos) {
  let t = reemplazar(CONTRATO, '| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|');
  t = t.replace(/^\| (RN-\d+) \| (.*?) \| (Acordada|A confirmar) \|/gm, (_, id, regla, estado) => `| ${id} | ${regla} | ${ejemplos[id] ?? '—'} | ${estado} |`);
  return t;
}

describe('sin observaciones y exit code', () => {
  test('un journey al día con ejemplo aprobado no tiene observaciones (exit 0)', () => {
    const ej = 'Almacén Sur tiene $50.000 de crédito y pide $80.000 → el pedido espera la aprobación del encargado.';
    const j = JOURNEY.replace('datos_origen: propuesto-por-agente', 'datos_origen: ejemplo-aprobado')
      .replace('{ regla: "sha256:0d21927f8dce" }', `{ regla: "sha256:0d21927f8dce", ejemplo: "${sello(ej)}" }`);
    const dir = proyecto({ contrato: conEjemplos({ 'RN-02': ej }), journey: j });
    esperar(lint(dir), { code: 0, stdout: `${CABECERA}\n✔ Sin observaciones.\n` });
  });

  test('las advertencias no hacen fallar (exit 0)', () => {
    const r = lint(proyecto());
    esperar(r, { code: 0, stdout: salida() });
  });

  test('sin argumentos lint trabaja sobre la carpeta actual', () => {
    const dir = proyecto();
    esperar(cvdd(['lint'], dir), { code: 0, stdout: salida() });
  });
});

describe('errores (exit 1)', () => {
  test('un journey cita una RN que no existe en el contrato', () => {
    const j = JOURNEY.replace('rn: [RN-02]', 'rn: [RN-02, RN-99]').replace(
      '  RN-02: { regla: "sha256:0d21927f8dce" }',
      '  RN-02: { regla: "sha256:0d21927f8dce" }\n  RN-99: { regla: "sha256:000000000000" }',
    );
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({ errores: ['J-01: cita RN-99, que no existe en el contrato.'] }),
    });
  });

  test('un journey cita un REQ que no existe en el contrato', () => {
    const j = reemplazar(JOURNEY, 'req: REQ-03', 'req: REQ-99');
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({ errores: ['J-01: cita REQ-99, que no existe en el contrato.'] }),
    });
  });

  test('un journey cita una RN «A confirmar»', () => {
    const j = JOURNEY.replace('rn: [RN-02]', 'rn: [RN-02, RN-06]').replace(
      '  RN-02: { regla: "sha256:0d21927f8dce" }',
      '  RN-02: { regla: "sha256:0d21927f8dce" }\n  RN-06: { regla: "sha256:000000000000" }',
    );
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({
        errores: ['J-01: cita RN-06, que está «A confirmar» en el contrato; solo las reglas acordadas o vigentes llevan misión.'],
      }),
    });
  });

  test('un journey cita una RN «Descartada»', () => {
    const contrato = reemplazar(CONTRATO, '| Acordada | docs/reuniones/2026-03-03-inicio.md · min 25 |', '| Descartada | docs/reuniones/2026-03-03-inicio.md · min 25 |');
    const j = JOURNEY.replace('rn: [RN-02]', 'rn: [RN-02, RN-05]').replace(
      '  RN-02: { regla: "sha256:0d21927f8dce" }',
      '  RN-02: { regla: "sha256:0d21927f8dce" }\n  RN-05: { regla: "sha256:000000000000" }',
    );
    esperar(lint(proyecto({ contrato, journey: j })), {
      code: 1,
      stdout: salida({
        errores: ['J-01: cita RN-05, que está «Descartada» en el contrato; solo las reglas acordadas o vigentes llevan misión.'],
      }),
    });
  });

  test('un ancla de un paso y uno de la comprobación no aparecen como data-cvdd-id', () => {
    const app = html(ANCLAS.filter((a) => a !== 'sel-comprador' && a !== 'lista-deposito'));
    esperar(lint(proyecto({ app })), {
      code: 1,
      stdout: salida({
        errores: [
          'J-01, paso 2: el ancla «sel-comprador» no aparece como data-cvdd-id en el código (app).',
          'J-01, comprobacion 2: el ancla «lista-deposito» no aparece como data-cvdd-id en el código (app).',
        ],
      }),
    });
  });

  test('reconoce data-cvdd-id con comillas simples y en JSX', () => {
    const app = `<button data-cvdd-id='btn-nuevo-pedido'/>\n<Select data-cvdd-id={"sel-comprador"}/>\n<p data-cvdd-id="estado-pedido"/>\n<ul data-cvdd-id="lista-deposito"/>\n`;
    const dir = proyecto({ app: null, extra: { 'app/Pedido.jsx': app } });
    esperar(lint(dir), { code: 0, stdout: salida() });
  });

  test('un texto que no está en data-cvdd-id (clase CSS o id) no cuenta como ancla', () => {
    const app = `<div class="btn-nuevo-pedido" id="sel-comprador" data-cvdd-id="estado-pedido"></div><i data-cvdd-id="lista-deposito"></i>`;
    esperar(lint(proyecto({ app })), {
      code: 1,
      stdout: salida({
        errores: [
          'J-01, paso 1: el ancla «btn-nuevo-pedido» no aparece como data-cvdd-id en el código (app).',
          'J-01, paso 2: el ancla «sel-comprador» no aparece como data-cvdd-id en el código (app).',
        ],
      }),
    });
  });

  test('la carpeta de código de cvdd.yaml no existe', () => {
    esperar(lint(proyecto({ app: null })), {
      code: 1,
      stdout: salida({ errores: ['cvdd/cvdd.yaml: la carpeta de código «app» no existe; no puedo comprobar las anclas.'] }),
    });
  });

  test('un paso tiene más de 25 palabras', () => {
    const dice = Array.from({ length: 26 }, (_, i) => `palabra${i}`).join(' ');
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'Tocá «Nuevo pedido» para empezar.', dice) })), {
      code: 1,
      stdout: salida({ errores: ['J-01, paso 1: «dice» tiene 26 palabras; el máximo es 25.'] }),
    });
  });

  test('un paso con exactamente 25 palabras y dos frases pasa', () => {
    const dice = `${Array.from({ length: 12 }, (_, i) => `a${i}`).join(' ')}. ${Array.from({ length: 13 }, (_, i) => `b${i}`).join(' ')}.`;
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'Tocá «Nuevo pedido» para empezar.', dice) })), { code: 0, stdout: salida() });
  });

  test('un paso tiene más de dos frases', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'Tocá «Nuevo pedido» para empezar.', 'Tocá acá. Esperá un poco. Seguí.') })), {
      code: 1,
      stdout: salida({ errores: ['J-01, paso 1: «dice» tiene 3 frases; el máximo es 2.'] }),
    });
  });

  test('un punto dentro de un importe no cuenta como fin de frase', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'Tocá «Nuevo pedido» para empezar.', 'Mirá los $50.000 de crédito. Después seguí.') })), {
      code: 0,
      stdout: salida(),
    });
  });

  test('un paso usa jerga técnica', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'Tocá «Nuevo pedido» para empezar.', 'Mandá el JSON al backend y a la API.') })), {
      code: 1,
      stdout: salida({ errores: ['J-01, paso 1: «dice» usa jerga técnica («JSON», «backend», «API»).'] }),
    });
  });

  test('el título y el resultado esperado también se revisan', () => {
    const j = reemplazar(
      reemplazar(JOURNEY, 'Un pedido que supera el crédito espera al encargado', 'Un pedido que pega contra la API'),
      'El pedido queda esperando la aprobación del encargado y no llega al depósito.',
      'El token vence. El pedido queda quieto. Nadie lo ve.',
    );
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({
        errores: [
          'J-01: «titulo» usa jerga técnica («API»).',
          'J-01: «espera» tiene 3 frases; el máximo es 2.',
          'J-01: «espera» usa jerga técnica («token»).',
        ],
      }),
    });
  });

  test('«estado» no se considera jerga', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'Tocá «Nuevo pedido» para empezar.', 'Mirá el estado del pedido.') })), {
      code: 0,
      stdout: salida(),
    });
  });

  test('falta comprobacion', () => {
    const j = JOURNEY.slice(0, JOURNEY.indexOf('comprobacion:'));
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({ errores: ['J-01: falta «comprobacion» (cómo se verifica el resultado en pantalla).'] }),
    });
  });

  const VENCIDO = 'J-01: venció: desde que se selló cambió la regla RN-02. Revisá el journey y repetí la misión; si el cambio fue solo de redacción, una persona lo confirma con «cvdd sellar J-01».';

  test('el sello no coincide: la regla cambió de contenido (journey vencido)', () => {
    const contrato = reemplazar(CONTRATO, 'supere su límite', 'alcance su límite');
    esperar(lint(proyecto({ contrato })), { code: 1, stdout: salida({ errores: [VENCIDO] }) });
  });

  test('espacios dobles, mayúsculas y tildes no vencen el journey', () => {
    const contrato = reemplazar(CONTRATO, 'supere su límite', 'SUPERE  su  limite');
    esperar(lint(proyecto({ contrato })), { code: 0, stdout: salida() });
  });

  test('el sello del ejemplo no coincide (journey vencido por el ejemplo)', () => {
    const ej = 'Almacén Sur tiene $50.000 de crédito y pide $80.000 → el pedido espera la aprobación del encargado.';
    const j = JOURNEY.replace('{ regla: "sha256:0d21927f8dce" }', `{ regla: "sha256:0d21927f8dce", ejemplo: "${sello(ej)}" }`);
    const nuevo = ej.replace('$80.000', '$90.000');
    esperar(lint(proyecto({ contrato: conEjemplos({ 'RN-02': nuevo }), journey: j })), {
      code: 1,
      stdout: salida({ errores: [VENCIDO.replace('la regla RN-02', 'el ejemplo de RN-02')] }),
    });
  });

  test('datos_origen ejemplo-aprobado con un ejemplo «(a confirmar)»', () => {
    const j = reemplazar(JOURNEY, 'datos_origen: propuesto-por-agente', 'datos_origen: ejemplo-aprobado');
    const contrato = conEjemplos({ 'RN-02': 'Almacén Sur pide $80.000 → el pedido espera (a confirmar)' });
    esperar(lint(proyecto({ contrato, journey: j })), {
      code: 1,
      stdout: salida({
        errores: ['J-01: «datos_origen» es ejemplo-aprobado, pero el ejemplo de RN-02 termina en «(a confirmar)»: el cliente todavía no lo aprobó.'],
        avisos: [],
      }),
    });
  });

  test('datos_origen ejemplo-aprobado sin ningún ejemplo en el contrato', () => {
    const j = reemplazar(JOURNEY, 'datos_origen: propuesto-por-agente', 'datos_origen: ejemplo-aprobado');
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({
        errores: ['J-01: «datos_origen» es ejemplo-aprobado, pero ninguna de las reglas que cita tiene un ejemplo en el contrato.'],
        avisos: [],
      }),
    });
  });

  test('un evento cambio sin valor (S2)', () => {
    const j = reemplazar(JOURNEY, '    valor: "Almacén Sur"\n', '');
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({ errores: ['J-01, paso 2: falta «valor» (obligatorio con evento cambio).'] }),
    });
  });

  test('una ruta de inicio que no empieza con / (S2)', () => {
    const j = reemplazar(JOURNEY, 'datos_origen:', 'ruta: pedidos\ndatos_origen:');
    esperar(lint(proyecto({ journey: j })), {
      code: 1,
      stdout: salida({ errores: ['J-01: ruta «pedidos» inválida (tiene que empezar con /).'] }),
    });
  });

  test('una ruta de inicio que saldría del sitio (//host, /\\host, esquema) es un error (S6)', () => {
    for (const ruta of ['//127.0.0.2:4173/', '/\\host/', '/a\\b', '///x', '"/\\thost/"']) {
      const yaml = ruta.startsWith('"') ? ruta : JSON.stringify(ruta);
      const j = reemplazar(JOURNEY, 'datos_origen:', `ruta: ${yaml}\ndatos_origen:`);
      const mostrado = ruta.startsWith('"') ? '/\thost/' : ruta;
      esperar(lint(proyecto({ journey: j })), {
        code: 1,
        stdout: salida({ errores: [`J-01: ruta «${mostrado}» inválida (tiene que ser una ruta de este sitio: una sola / al principio, sin \\ ni caracteres de control).`] }),
      });
    }
  });

  test('una ruta de inicio válida se acepta (S2)', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'datos_origen:', 'ruta: /pedidos\ndatos_origen:') })), { code: 0, stdout: salida() });
  });

  test('sin_mision sin motivo (S2)', () => {
    const config = reemplazar(CONFIG, '  RN-03: "Se prueba a mano."', '  RN-03:');
    esperar(lint(proyecto({ config })), {
      code: 1,
      stdout: salida({
        errores: ['cvdd/cvdd.yaml: sin_mision: falta el motivo de RN-03.'],
        avisos: [AVISO(), 'bcdd/contrato.md: RN-03 está acordada y no tiene journey ni motivo en «sin_mision».'],
      }),
    });
  });

  test('el YAML de un journey es inválido', () => {
    const j = reemplazar(JOURNEY, 'titulo: "Un pedido que supera el crédito espera al encargado"', 'titulo: "sin cerrar');
    const r = lint(proyecto({ journey: j }));
    assert.equal(r.code, 1);
    assert.equal(r.stderr, '');
    assert.match(r.stdout, /^✖ cvdd\/journeys\/vendedor\/J-01\.yaml: YAML inválido, línea 3: comilla sin cerrar/m);
    assert.match(r.stdout, /1 error, /);
  });

  test('no existe cvdd/cvdd.yaml', () => {
    esperar(lint(proyecto({ config: null })), {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/cvdd.yaml: no existe el archivo (configuración del proyecto: contrato y roles).\n\n1 error, 0 advertencias.\n',
    });
  });

  test('no se puede leer el contrato', () => {
    esperar(lint(proyecto({ contrato: null })), {
      code: 1,
      stdout: 'CVDD lint\n✖ cvdd/cvdd.yaml: no pude leer el contrato bcdd/contrato.md.\n\n1 error, 0 advertencias.\n',
    });
  });
});

function AVISO() {
  return 'J-01: usa datos propuestos por el agente; pedir ejemplos aprobados en BCDD.';
}

describe('advertencias (exit 0)', () => {
  test('el contrato está en borrador', () => {
    esperar(lint(proyecto({ contrato: CONTRATO_EJEMPLO })), {
      code: 0,
      stdout: salida({
        cabecera: CABECERA.replace('(aprobado)', '(borrador)'),
        avisos: ['bcdd/contrato.md: El contrato está en borrador: no ofrecer misiones al cliente todavía.', AVISO()],
      }),
    });
  });

  test('los datos son propuestos por el agente', () => {
    esperar(lint(proyecto()), { code: 0, stdout: salida({ avisos: [`! ${AVISO()}`] }) });
  });

  test('una RN acordada con pantalla no tiene journey ni motivo', () => {
    const config = reemplazar(CONFIG, '  RN-03: "Se prueba a mano."\n', '');
    esperar(lint(proyecto({ config })), {
      code: 0,
      stdout: salida({ avisos: [AVISO(), 'bcdd/contrato.md: RN-03 está acordada y no tiene journey ni motivo en «sin_mision».'] }),
    });
  });

  test('una RN acordada que no está en ningún requisito activo no avisa', () => {
    const contrato = CONTRATO.replace('| RN-05, RN-06 |', '| RN-06 |');
    const config = reemplazar(CONFIG, '  RN-05: "Se prueba a mano."\n', '');
    esperar(lint(proyecto({ contrato, config })), { code: 0, stdout: salida() });
  });
});

describe('journeys y configuración inválidos (pendientes S3)', () => {
  const JOURNEY_ENCARGADO = JOURNEY.replace('rol: vendedor', 'rol: encargado');

  test('un id de journey repetido es un error en el segundo archivo', () => {
    const dir = proyecto({ extra: { 'cvdd/journeys/encargado/J-01.yaml': JOURNEY_ENCARGADO } });
    esperar(lint(dir), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA.replace('1 journey', '2 journeys'),
        errores: ['J-01: el id J-01 está repetido (también en cvdd/journeys/encargado/J-01.yaml).'],
        avisos: [AVISO(), AVISO()],
      }),
    });
  });

  test('un rol que no está en cvdd.yaml es un error', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'rol: vendedor', 'rol: gerente') })), {
      code: 1,
      stdout: salida({ errores: ['J-01: el rol «gerente» no está en cvdd.yaml (vendedor, encargado).'] }),
    });
  });

  test('«codigo» absoluto o con «..» es un error y se busca en todo el proyecto', () => {
    for (const codigo of ['/etc', '../afuera', 'app/../../x', '[app, /etc]', '"a\\\\..\\\\b"']) {
      const config = reemplazar(CONFIG, 'codigo: app', `codigo: ${codigo}`);
      esperar(lint(proyecto({ config })), {
        code: 1,
        stdout: salida({ errores: ['cvdd/cvdd.yaml: el campo «codigo» de cvdd.yaml tiene que ser una carpeta (o lista de carpetas) relativa al proyecto.'] }),
      });
    }
  });

  test('«limites» inválido: no es un mapa o un valor no es número', () => {
    const casos = [
      ['limites: 5', 'J-01: limites tiene que ser un mapa (tiempo_maximo_s, errores_tolerados).'],
      ['limites: { tiempo_maximo_s: rápido }', 'J-01: limites.tiempo_maximo_s tiene que ser un número.'],
      ['limites: { errores_tolerados: "1" }', 'J-01: limites.errores_tolerados tiene que ser un número.'],
    ];
    for (const [linea, error] of casos) {
      esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'datos_origen:', `${linea}\ndatos_origen:`) })), { code: 1, stdout: salida({ errores: [error] }) });
    }
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'datos_origen:', 'limites: { tiempo_maximo_s: 30, errores_tolerados: 0 }\ndatos_origen:') })), { code: 0, stdout: salida() });
  });

  test('«modos» inválido: lista vacía, no es lista o un modo desconocido', () => {
    const casos = [
      ['modos: []', 'J-01: modos tiene que ser una lista (test, mision, ayuda).'],
      ['modos: test', 'J-01: modos tiene que ser una lista (test, mision, ayuda).'],
      ['modos: [test, nada]', 'J-01: modos: «nada» inválido (test, mision, ayuda).'],
    ];
    for (const [linea, error] of casos) {
      esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'datos_origen:', `${linea}\ndatos_origen:`) })), { code: 1, stdout: salida({ errores: [error] }) });
    }
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'datos_origen:', 'modos: [test, ayuda]\ndatos_origen:') })), { code: 0, stdout: salida() });
  });

  test('un journey .yml se carga igual que uno .yaml (y cuenta)', () => {
    esperar(lint(proyecto({ journey: null, extra: { 'cvdd/journeys/vendedor/J-01.yml': JOURNEY } })), { code: 0, stdout: salida() });
  });

  test('un .yml con un id ya usado por un .yaml se detecta como repetido', () => {
    const dir = proyecto({ extra: { 'cvdd/journeys/vendedor/J-01b.yml': JOURNEY } });
    esperar(lint(dir), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA.replace('1 journey', '2 journeys'),
        errores: ['J-01: el id J-01 está repetido (también en cvdd/journeys/vendedor/J-01.yaml).'],
        avisos: [AVISO(), AVISO()],
      }),
    });
  });
});

describe('entradas ilegibles no cortan el lint (pendientes S1)', () => {
  const enlazar = (dir, destino, rel) => symlinkSync(destino, join(dir, rel));

  test('un symlink roto o en bucle dentro del código se ignora', () => {
    const dir = proyecto();
    enlazar(dir, 'no-existe', 'app/roto.html');
    enlazar(dir, 'bucle', 'app/bucle');
    enlazar(dir, '.', 'app/yo');
    esperar(lint(dir), { code: 0, stdout: salida() });
  });

  test('con «codigo» por defecto (todo el proyecto) también se ignoran', () => {
    const dir = proyecto({ config: CONFIG.replace('codigo: app\n', '') });
    enlazar(dir, 'no-existe', 'roto.js');
    enlazar(dir, 'bucle', 'bucle');
    enlazar(dir, '.', 'app/raiz');
    esperar(lint(dir), { code: 0, stdout: salida() });
  });

  test('un symlink roto o en bucle bajo cvdd/journeys se ignora', () => {
    const dir = proyecto();
    enlazar(dir, 'no-existe', 'cvdd/journeys/fantasma');
    enlazar(dir, 'lazo', 'cvdd/journeys/lazo');
    esperar(lint(dir), { code: 0, stdout: salida() });
  });

  test('un symlink roto con nombre .yaml se informa como error de lectura, sin romper', () => {
    const dir = proyecto();
    enlazar(dir, 'no-existe', 'cvdd/journeys/vendedor/J-02.yaml');
    esperar(lint(dir), {
      code: 1,
      stdout: salida({
        cabecera: CABECERA.replace('1 journey', '2 journeys'),
        errores: ['cvdd/journeys/vendedor/J-02.yaml: no se pudo leer el archivo.'],
      }),
    });
  });
});

describe('uso de la CLI', () => {
  test('sin comando muestra el uso y sale con 2', () => {
    const r = cvdd([], RAIZ);
    assert.equal(r.code, 2);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'Uso:\n  cvdd lint [carpeta]\n  cvdd sellar J-NN [carpeta]\n  cvdd informe [carpeta] [--json] [--eventos <archivo.json>] [--corridas <carpeta>]\n  cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]\n');
  });

  test('un comando desconocido sale con 2', () => {
    const r = cvdd(['borrar'], RAIZ);
    assert.equal(r.code, 2);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'Comando desconocido: «borrar».\nUso:\n  cvdd lint [carpeta]\n  cvdd sellar J-NN [carpeta]\n  cvdd informe [carpeta] [--json] [--eventos <archivo.json>] [--corridas <carpeta>]\n  cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]\n');
  });
});

describe('ID de journey: un solo patrón (pendientes S4)', () => {
  test('un id J-1 (un dígito) es inválido y el error se nombra por archivo', () => {
    esperar(lint(proyecto({ journey: reemplazar(JOURNEY, 'id: J-01', 'id: J-1') })), {
      code: 1,
      stdout: salida({
        errores: ['cvdd/journeys/vendedor/J-01.yaml: id «J-1» inválido (formato J-NN).'],
        avisos: ['cvdd/journeys/vendedor/J-01.yaml: usa datos propuestos por el agente; pedir ejemplos aprobados en BCDD.'],
      }),
    });
  });
});
