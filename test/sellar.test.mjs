// `cvdd sellar J-NN` (docs/cvdd.md §6.2, S3).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { sello } from '../skills/cvdd/scripts/lib/sello.mjs';
import { CONTRATO, CONFIG, JOURNEY, RAIZ, cvdd, leer, limpiar, lint, proyecto, sellar } from './helpers.mjs';

afterEach(limpiar);

const RUTA = 'cvdd/journeys/vendedor/J-01.yaml';
const VIEJO = 'sha256:0d21927f8dce';
const REGLA_NUEVA = 'Cuando un pedido hace que el comprador alcance su límite, queda frenado hasta que el encargado lo aprueba o lo rechaza.';
const contratoCambiado = () => CONTRATO.replace(/Cuando un pedido .*? lo rechaza\./, REGLA_NUEVA);

test('actualiza el sello de un journey vencido y no cambia nada más (el lint pasa a verde)', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  assert.equal(lint(dir).code, 1);
  const nuevo = sello(REGLA_NUEVA);
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: ${VIEJO} → ${nuevo}).\n`);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), JOURNEY.replace(VIEJO, nuevo));
  assert.equal(lint(dir).code, 0);
});

test('actualiza también el sello del ejemplo cuando el journey lo usa', () => {
  const ej = 'Pide $80.000 → espera.';
  const ej2 = 'Pide $90.000 → espera.';
  const conEj = (e) => CONTRATO.replace('| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|')
    .replace(/^\| (RN-\d+) \| (.*?) \| (Acordada|A confirmar) \|/gm, (_, id, regla, estado) => `| ${id} | ${regla} | ${id === 'RN-02' ? e : '—'} | ${estado} |`);
  const journey = JOURNEY.replace(`{ regla: "${VIEJO}" }`, `{ regla: "${VIEJO}", ejemplo: "${sello(ej)}" }`);
  const dir = proyecto({ contrato: conEj(ej2), journey });
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `J-01: sello actualizado (RN-02, ejemplo: ${sello(ej)} → ${sello(ej2)}).\n`);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(sello(ej), sello(ej2)));
});

test('funciona con el sello escrito en bloque, conservando comentarios y orden', () => {
  const journey = JOURNEY.replace(`  RN-02: { regla: "${VIEJO}" }`, `  RN-02:\n    regla: "${VIEJO}"   # sellado el 2026-03-18`);
  const dir = proyecto({ contrato: contratoCambiado(), journey });
  const r = sellar('J-01', dir);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(VIEJO, sello(REGLA_NUEVA)));
});

test('si el sello ya está al día no toca el archivo', () => {
  const dir = proyecto();
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, 'J-01: el sello ya está al día; no se cambió nada.\n');
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('un journey que no existe sale con 1 y no escribe nada', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  const r = sellar('J-09', dir);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'No encontré el journey J-09 en cvdd/journeys/.\n');
  assert.equal(r.code, 1);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('un journey que cita una RN que ya no existe no se puede sellar', () => {
  const contrato = CONTRATO.replace(/^\| RN-02 \|.*\n/m, '');
  const dir = proyecto({ contrato });
  const r = sellar('J-01', dir);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'J-01 cita RN-02, que no existe en el contrato: no puedo sellarlo.\n');
  assert.equal(r.code, 1);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('sin ID válido muestra el uso y sale con 2', () => {
  for (const args of [['sellar'], ['sellar', 'j1']]) {
    const r = cvdd(args, RAIZ);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'Uso:\n  cvdd lint [carpeta]\n  cvdd sellar J-NN [carpeta]\n  cvdd informe [carpeta] [--json] [--eventos <archivo.json>] [--corridas <carpeta>]\n  cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]\n');
    assert.equal(r.code, 2);
  }
});

test('sellar en la carpeta actual cuando no se pasa carpeta', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  const r = cvdd(['sellar', 'J-01'], dir);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), JOURNEY.replace(VIEJO, sello(REGLA_NUEVA)));
});

test('sellar no toca cvdd.yaml ni el contrato', () => {
  const dir = proyecto({ contrato: contratoCambiado() });
  sellar('J-01', dir);
  assert.equal(leer(dir, 'cvdd/cvdd.yaml'), CONFIG);
  assert.equal(leer(dir, 'bcdd/contrato.md'), contratoCambiado());
});

// --- Pendientes S2: configuración inválida y sellos mal formados ---

test('sin «fuente» en cvdd.yaml sellar muestra el problema de configuración y sale con 1', () => {
  const config = CONFIG.replace('fuente: { tipo: bcdd, contrato: bcdd/contrato.md }\n', '');
  const dir = proyecto({ contrato: contratoCambiado(), config });
  const r = sellar('J-01', dir);
  assert.equal(r.stdout, '');
  assert.equal(
    r.stderr,
    'cvdd/cvdd.yaml: falta el campo «fuente» en cvdd.yaml: usá «fuente: { tipo: bcdd, contrato: bcdd/contrato.md }» o «fuente: { tipo: propia, reglas: cvdd/reglas.md }»\n',
  );
  assert.equal(r.code, 1);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('con una configuración usable pero con problemas, sellar los muestra y no escribe nada', () => {
  const config = CONFIG.replace('roles: [vendedor, encargado]\n', '').replace('codigo: app', 'codigo: /etc');
  const dir = proyecto({ contrato: contratoCambiado(), config });
  const r = sellar('J-01', dir);
  assert.equal(r.stdout, '');
  assert.equal(
    r.stderr,
    'cvdd/cvdd.yaml: el campo «roles» de cvdd.yaml tiene que ser una lista de nombres\n'
      + 'cvdd/cvdd.yaml: el campo «codigo» de cvdd.yaml tiene que ser una carpeta (o lista de carpetas) relativa al proyecto\n',
  );
  assert.equal(r.code, 1);
  assert.equal(leer(dir, RUTA), JOURNEY);
});

test('un sello guardado con caracteres especiales de RegExp se reescribe sin romper', () => {
  for (const raro of ['sha256:[zz', 'sha256:(((', 'sha256:a+b*', 'sha256:^$|.?']) {
    const journey = JOURNEY.replace(VIEJO, raro);
    const dir = proyecto({ journey });
    const r = sellar('J-01', dir);
    assert.equal(r.stderr, '', raro);
    assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: ${raro} → ${VIEJO}).\n`, raro);
    assert.equal(r.code, 0, raro);
    assert.equal(leer(dir, RUTA), JOURNEY, raro);
  }
});

// --- Pendientes S4: el patrón de ID de journey es uno solo (J-NN, dos dígitos o más) ---

test('S4: «J-1» no es un ID de journey: el uso incorrecto sale con 2 y «J-100» sí se busca', () => {
  const r = cvdd(['sellar', 'J-1', proyecto()], RAIZ);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'Uso:\n  cvdd lint [carpeta]\n  cvdd sellar J-NN [carpeta]\n  cvdd informe [carpeta] [--json] [--eventos <archivo.json>] [--corridas <carpeta>]\n  cvdd agente [carpeta] [--journey J-NN]... [--modelo ID] [--max-acciones N] [--max-tokens N] [--entorno URL] [--json]\n');
  assert.equal(r.code, 2);
  const s = sellar('J-100', proyecto());
  assert.equal(s.stderr, 'No encontré el journey J-100 en cvdd/journeys/.\n');
  assert.equal(s.code, 1);
});

// --- S3 (cvdd-restantes): una sola forma de reemplazar, en línea y en bloque ---

// Un sello con caracteres de RegExp, igual en dos RN no citadas y en un comentario: solo cambia el de RN-02.
const RARO = 'sha256:(a+[b]*$1)';
const OTRA = (valor, rn = 'RN-05') => `  ${rn}: { regla: "${valor}" }   # regla: ${valor}\n`;

test('S3: en línea, con un sello de caracteres de RegExp, solo cambia RN-02 (otras RN y comentarios con el mismo valor quedan igual)', () => {
  const journey = JOURNEY.replace(`  RN-02: { regla: "${VIEJO}" }\n`, `  # regla: ${RARO}\n  RN-02: { regla: "${RARO}" }   # antes: regla: ${RARO}\n${OTRA(RARO)}  RN-06: { regla: "${RARO}" }\n`);
  const dir = proyecto({ journey });
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: ${RARO} → ${VIEJO}).\n`);
  assert.equal(r.code, 0);
  assert.equal(
    leer(dir, RUTA),
    journey.replace(`RN-02: { regla: "${RARO}" }`, `RN-02: { regla: "${VIEJO}" }`),
  );
});

test('S3: en bloque, con un sello de caracteres de RegExp, solo cambia RN-02 (otras RN y comentarios con el mismo valor quedan igual)', () => {
  const journey = JOURNEY.replace(
    `  RN-02: { regla: "${VIEJO}" }\n`,
    `  # regla: ${RARO}\n  RN-02:\n    # regla: ${RARO}\n    regla: "${RARO}"   # antes: regla: ${RARO}\n  RN-05:\n    regla: "${RARO}"\n${OTRA(RARO, 'RN-06')}`,
  );
  const dir = proyecto({ journey });
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: ${RARO} → ${VIEJO}).\n`);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(`    regla: "${RARO}"   # antes`, `    regla: "${VIEJO}"   # antes`));
});

test('S3: en bloque, regla y ejemplo se reemplazan cada uno en su línea, con comillas simples o sin comillas', () => {
  const ej = 'Pide $80.000 → espera.';
  const ej2 = 'Pide $90.000 → espera.';
  const conEj = (e) => CONTRATO.replace('| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|')
    .replace(/^\| (RN-\d+) \| (.*?) \| (Acordada|A confirmar) \|/gm, (_, id, regla, estado) => `| ${id} | ${regla} | ${id === 'RN-02' ? e : '—'} | ${estado} |`);
  const contrato = conEj(ej2).replace(/Cuando un pedido .*? lo rechaza\./, REGLA_NUEVA);
  const journey = JOURNEY.replace(`  RN-02: { regla: "${VIEJO}" }`, `  RN-02:\n    regla: '${VIEJO}'\n    ejemplo: ${sello(ej)}`);
  const dir = proyecto({ contrato, journey });
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(VIEJO, sello(REGLA_NUEVA)).replace(sello(ej), sello(ej2)));
});

test('S3: en línea, regla y ejemplo en la misma línea se reemplazan los dos', () => {
  const ej = 'Pide $80.000 → espera.';
  const ej2 = 'Pide $90.000 → espera.';
  const conEj = (e) => CONTRATO.replace('| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|')
    .replace(/^\| (RN-\d+) \| (.*?) \| (Acordada|A confirmar) \|/gm, (_, id, regla, estado) => `| ${id} | ${regla} | ${id === 'RN-02' ? e : '—'} | ${estado} |`);
  const contrato = conEj(ej2).replace(/Cuando un pedido .*? lo rechaza\./, REGLA_NUEVA);
  const journey = JOURNEY.replace(`{ regla: "${VIEJO}" }`, `{ regla: "${VIEJO}", ejemplo: "${sello(ej)}" }`);
  const dir = proyecto({ contrato, journey });
  const r = sellar('J-01', dir);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(VIEJO, sello(REGLA_NUEVA)).replace(sello(ej), sello(ej2)));
});

// --- S5b (cvdd-restantes): sellar nunca cambia el texto de un comentario YAML ---

test('S3: otra RN con el mismo valor viejo y los comentarios no se tocan (en línea y bloque)', () => {
  const R3 = 'Si el encargado rechaza un pedido, tiene que indicar el motivo y el vendedor lo recibe.';
  const v = sello(R3);
  for (const bloque of [
    `sello:   # antes ${v}\n  # RN-02 tenía ${v}\n  RN-03: { regla: "${v}" }   # regla: ${v}\n  RN-02: { regla: "${v}" }\n`,
    `sello:\n  RN-03:\n    regla: "${v}"   # ${v}\n  # regla: ${v}\n  RN-02:\n    # regla: ${v}\n    regla: "${v}"\n`,
  ]) {
    const journey = JOURNEY.replace('rn: [RN-02]', 'rn: [RN-02, RN-03]').replace(`sello:\n  RN-02: { regla: "${VIEJO}" }\n`, () => bloque);
    const dir = proyecto({ contrato: contratoCambiado(), journey });
    assert.equal(sellar('J-01', dir).code, 0);
    const esperado = bloque.replace(/(RN-02: \{ regla: "|RN-02:\n    # regla: [^\n]*\n    regla: ")[^"]*/, (_, a) => a + sello(REGLA_NUEVA));
    assert.equal(leer(dir, RUTA), journey.replace(bloque, () => esperado));
  }
});

test('S5b: un comentario en la línea de la RN (formato en bloque) con el valor viejo no se reescribe; solo el valor de «regla:»', () => {
  const journey = JOURNEY.replace(`  RN-02: { regla: "${VIEJO}" }`, `  RN-02:   # regla: ${VIEJO}\n    regla: "${VIEJO}"`);
  const dir = proyecto({ contrato: contratoCambiado(), journey });
  const r = sellar('J-01', dir);
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, `J-01: sello actualizado (RN-02, regla: ${VIEJO} → ${sello(REGLA_NUEVA)}).\n`);
  assert.equal(r.code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(`regla: "${VIEJO}"`, `regla: "${sello(REGLA_NUEVA)}"`));
});

test('S5b: el comentario con el valor viejo antes y después del valor (formato en bloque) tampoco cambia', () => {
  const journey = JOURNEY.replace(
    `  RN-02: { regla: "${VIEJO}" }`,
    `  RN-02:   # ${VIEJO}\n    # regla: ${VIEJO}\n    regla: ${VIEJO}   # regla: ${VIEJO}\n    # regla: ${VIEJO}`,
  );
  const dir = proyecto({ contrato: contratoCambiado(), journey });
  assert.equal(sellar('J-01', dir).code, 0);
  assert.equal(leer(dir, RUTA), journey.replace(`    regla: ${VIEJO}   #`, `    regla: ${sello(REGLA_NUEVA)}   #`));
});

test('S5b: un «#» dentro de comillas no es un comentario; el comentario de después sí y queda igual', () => {
  const raro = 'sha256:a #b';
  for (const q of ['"', "'"]) {
    const linea = `  RN-02: { regla: ${q}${raro}${q} }   # regla: ${q}${raro}${q}`;
    const journey = JOURNEY.replace(`  RN-02: { regla: "${VIEJO}" }`, linea);
    const dir = proyecto({ journey });
    const r = sellar('J-01', dir);
    assert.equal(r.stderr, '', linea);
    assert.equal(r.code, 0, linea);
    assert.equal(leer(dir, RUTA), journey.replace(`{ regla: ${q}${raro}${q} }`, `{ regla: ${q}${VIEJO}${q} }`), linea);
  }
});

test('S5b: en línea, regla y ejemplo se reemplazan en el código y el comentario de la misma línea queda igual', () => {
  const ej = 'Pide $80.000 → espera.';
  const ej2 = 'Pide $90.000 → espera.';
  const conEj = (e) => CONTRATO.replace('| ID | Regla | Estado | Fuente |\n|---|---|---|---|', '| ID | Regla | Ejemplo | Estado | Fuente |\n|---|---|---|---|---|')
    .replace(/^\| (RN-\d+) \| (.*?) \| (Acordada|A confirmar) \|/gm, (_, id, regla, estado) => `| ${id} | ${regla} | ${id === 'RN-02' ? e : '—'} | ${estado} |`);
  const contrato = conEj(ej2).replace(/Cuando un pedido .*? lo rechaza\./, REGLA_NUEVA);
  const comentario = `# regla: ${VIEJO} ejemplo: ${sello(ej)}`;
  const journey = JOURNEY.replace(`  RN-02: { regla: "${VIEJO}" }`, `  RN-02: { regla: "${VIEJO}", ejemplo: "${sello(ej)}" }   ${comentario}`);
  const dir = proyecto({ contrato, journey });
  assert.equal(sellar('J-01', dir).code, 0);
  assert.equal(
    leer(dir, RUTA),
    journey.replace(`{ regla: "${VIEJO}", ejemplo: "${sello(ej)}" }`, `{ regla: "${sello(REGLA_NUEVA)}", ejemplo: "${sello(ej2)}" }`),
  );
});

// --- Review R3-001 (cvdd-restantes): el escape '' de YAML no cierra un texto entre comillas simples ---
test("R3-001: en comillas simples, '' es una comilla escapada y un « #» posterior sigue siendo texto", async () => {
  const { inicioComentario } = await import('../skills/cvdd/scripts/lib/sellar.mjs');
  const casos = [
    ["regla: 'it''s #x'", "regla: 'it''s #x'".length],
    ["regla: 'it''s #x'  # nota", "regla: 'it''s #x'  ".length],
    ["regla: '''#'' no'  # c", "regla: '''#'' no'  ".length],
    ["regla: 'a' # c", "regla: 'a' ".length],
    ['regla: "a\\" #b"  # c', 'regla: "a\\" #b"  '.length],
    ['# todo comentario', 0],
  ];
  for (const [linea, esperado] of casos) assert.equal(inicioComentario(linea), esperado, linea);
});
