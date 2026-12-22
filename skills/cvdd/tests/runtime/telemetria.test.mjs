// v0.4 · Telemetría (docs/cvdd.md §10): eventos PostHog con el contexto del journey, solo con consentimiento previo y
// nunca con lo que la persona escribió. Todo con un cliente falso: CVDD no trae PostHog, usa el de la aplicación.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearTelemetria, EVENTOS, sanear } from '../../runtime/telemetria.mjs';
import { eventoMision, resultadoMision } from '../../runtime/telemetria-mision.mjs';

const JOURNEY = {
  id: 'J-01',
  pasos: [
    { ancla: 'btn-nuevo-pedido', evento: 'click' },
    { ancla: 'sel-comprador', evento: 'cambio', valor: 'Almacén Sur' },
    { ancla: 'sel-producto', evento: 'cambio', valor: 'Harina 000 x 25 kg' },
    { ancla: 'btn-enviar-pedido', evento: 'click' },
  ],
};

// Un cliente como el de posthog-js: anota cada llamada, de cualquier método.
function clienteFalso(extra = {}) {
  const llamadas = [];
  const cliente = new Proxy({ has_opted_out_capturing: () => false, ...extra }, {
    get(base, nombre) {
      if (nombre in base) return base[nombre];
      return (...args) => { llamadas.push([String(nombre), ...args]); };
    },
  });
  return { cliente, llamadas, capturas: () => llamadas.filter(([m]) => m === 'capture').map(([, evento, props]) => ({ evento, props })) };
}
const fabrica = (c, opciones = {}) => crearTelemetria({ proveedor: 'posthog', cliente: () => c.cliente, ...opciones });

test('los nombres de los eventos son los de la sección 10', () => {
  assert.deepEqual(EVENTOS, { iniciado: 'cvdd_journey_iniciado', paso: 'cvdd_paso_completado', abandonado: 'cvdd_journey_abandonado' });
  assert.equal(eventoMision, 'cvdd_mision_resultado');
});

test('«Consentimiento previo»: antes de consentir no se envía nada, y lo de antes no se guarda para después', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  assert.equal(t.consentido(), false);
  const seguimiento = t.rastrear(JOURNEY, 'ayuda');
  seguimiento.alIniciar();
  seguimiento.alPaso({ indice: 0, ancla: 'btn-nuevo-pedido', evento: 'click', ms: 800 });
  seguimiento.alAbandonar({ pasos: [{ ancla: 'btn-nuevo-pedido', evento: 'click', ms: 800 }] });
  assert.deepEqual(c.llamadas, []);
  t.consentir();
  assert.equal(t.consentido(), true);
  assert.deepEqual(c.llamadas, [], 'consentir no reenvía lo que pasó antes: nunca se guardó');
});

test('con consentimiento: iniciado, paso completado (con su tiempo) y abandonado llevan solo journey, modo, paso, ancla y tiempo', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  const s = t.rastrear(JOURNEY, 'ayuda');
  s.alIniciar();
  s.alPaso({ indice: 0, ancla: 'btn-nuevo-pedido', evento: 'click', ms: 812.4 });
  s.alPaso({ indice: 1, ancla: 'sel-comprador', evento: 'cambio', ms: 1530 });
  s.alAbandonar({ pasos: [{ ancla: 'btn-nuevo-pedido', evento: 'click', ms: 812 }, { ancla: 'sel-comprador', evento: 'cambio', ms: 1530 }] });
  assert.deepEqual(c.capturas(), [
    { evento: 'cvdd_journey_iniciado', props: { journey: 'J-01', modo: 'ayuda' } },
    { evento: 'cvdd_paso_completado', props: { journey: 'J-01', modo: 'ayuda', paso: 1, ancla: 'btn-nuevo-pedido', ms: 812 } },
    { evento: 'cvdd_paso_completado', props: { journey: 'J-01', modo: 'ayuda', paso: 2, ancla: 'sel-comprador', ms: 1530 } },
    { evento: 'cvdd_journey_abandonado', props: { journey: 'J-01', modo: 'ayuda', paso: 3, ancla: 'sel-producto' } },
  ]);
});

test('cerrar la guía después del último paso no es un abandono; el modo de una novedad se distingue', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  const s = t.rastrear(JOURNEY, 'novedad');
  s.alAbandonar({ pasos: JOURNEY.pasos.map((p) => ({ ancla: p.ancla, evento: p.evento, ms: 10 })) });
  assert.deepEqual(c.capturas(), []);
  s.alIniciar();
  assert.deepEqual(c.capturas()[0].props, { journey: 'J-01', modo: 'novedad' });
});

test('cerrar la pantalla inicial de una novedad no es abandonar el paso 1', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  t.rastrear(JOURNEY, 'novedad').alAbandonar({ pasos: [], enIntro: true });
  assert.deepEqual(c.capturas(), []);
  t.rastrear(JOURNEY, 'novedad').alAbandonar({ pasos: [] });
  assert.deepEqual(c.capturas().map((x) => x.props.paso), [1]);
});

test('el evento de la misión lleva el resultado y la duración, y nada de lo que la persona escribió ni vio', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  resultadoMision(t, {
    cvdd: 1, modo: 'mision', journey: 'J-01', resultado: 'no_es_lo_que_quiero', duracion_s: 42, errores: 1,
    cita: 'Mi clave es SECRETO-123', persona: { nombre: 'Marta Gómez', rol: 'encargado', organizacion: 'Distribuidora Norte' },
    comprobacion: [{ ancla: 'estado-pedido', visto: 'SECRETO-123', ok: true }], pasos: [{ ancla: 'x', ms: 3 }], espacio: 'tenant-9', build: 'abc',
  });
  assert.deepEqual(c.capturas(), [{ evento: 'cvdd_mision_resultado', props: { journey: 'J-01', modo: 'mision', resultado: 'no_es_lo_que_quiero', duracion_s: 42 } }]);
  assert.doesNotMatch(JSON.stringify(c.llamadas), /SECRETO|Marta|Norte|tenant-9/);
});

test('sin consentimiento tampoco se envía el resultado de la misión', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  resultadoMision(t, { journey: 'J-01', resultado: 'aprobada', duracion_s: 5 });
  assert.deepEqual(c.llamadas, []);
});

test('retirar el consentimiento corta el envío en el acto', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  const s = t.rastrear(JOURNEY, 'ayuda');
  s.alIniciar();
  t.retirar();
  assert.equal(t.consentido(), false);
  s.alPaso({ indice: 0, ancla: 'btn-nuevo-pedido', evento: 'click', ms: 5 });
  assert.equal(c.capturas().length, 1);
});

test('un consentimiento dado por la aplicación con una función: solo vale si devuelve exactamente true, y consentir() no lo reemplaza', () => {
  for (const respuesta of [false, undefined, null, 1, 'si', 'true', {}, []]) {
    const c = clienteFalso();
    const t = fabrica(c, { consentimiento: () => respuesta });
    t.consentir();
    t.rastrear(JOURNEY, 'ayuda').alIniciar();
    assert.deepEqual(c.llamadas, [], String(respuesta));
  }
  const c = clienteFalso();
  const t = fabrica(c, { consentimiento: () => { throw new Error('el gestor de consentimiento falló'); } });
  assert.doesNotThrow(() => t.rastrear(JOURNEY, 'ayuda').alIniciar());
  assert.deepEqual(c.llamadas, []);
  // true exacto, y se consulta en cada envío: si la persona lo retira, se corta.
  const d = clienteFalso();
  let ok = true;
  const u = fabrica(d, { consentimiento: () => ok });
  const s = u.rastrear(JOURNEY, 'ayuda');
  s.alIniciar();
  ok = false;
  s.alIniciar();
  assert.equal(d.capturas().length, 1);
});

test('configurar cambia el cliente o la función de consentimiento después de crear la telemetría', () => {
  const a = clienteFalso();
  const b = clienteFalso();
  const t = fabrica(a);
  t.consentir();
  t.configurar({ cliente: b.cliente });
  t.rastrear(JOURNEY, 'ayuda').alIniciar();
  assert.equal(a.capturas().length, 0);
  assert.equal(b.capturas().length, 1);
});

test('sin cliente, o con uno que no sabe capturar o que falla: no envía y nunca lanza', () => {
  for (const cliente of [undefined, null, {}, { capture: 'no' }, 3, { capture() { throw new Error('PostHog falló'); } }]) {
    const t = crearTelemetria({ proveedor: 'posthog', cliente: () => cliente });
    t.consentir();
    assert.doesNotThrow(() => t.rastrear(JOURNEY, 'ayuda').alIniciar(), String(cliente));
    assert.equal(t.enviar(EVENTOS.iniciado, { journey: 'J-01', modo: 'ayuda' }), false);
  }
  const t = crearTelemetria({ proveedor: 'posthog', cliente: () => { throw new Error('no hay window.posthog'); } });
  t.consentir();
  assert.doesNotThrow(() => t.rastrear(JOURNEY, 'ayuda').alIniciar());
  // El cliente por defecto es `posthog` de la página: si no existe, no pasa nada.
  const sinPagina = crearTelemetria({ proveedor: 'posthog' });
  sinPagina.consentir();
  assert.doesNotThrow(() => sinPagina.rastrear(JOURNEY, 'ayuda').alIniciar());
  assert.equal(sinPagina.enviar(EVENTOS.iniciado, { journey: 'J-01', modo: 'ayuda' }), false);
});

test('si la persona se dio de baja en PostHog (has_opted_out_capturing) no se envía aunque la aplicación haya consentido', () => {
  const c = clienteFalso({ has_opted_out_capturing: () => true });
  const t = fabrica(c);
  t.consentir();
  t.rastrear(JOURNEY, 'ayuda').alIniciar();
  assert.deepEqual(c.llamadas, []);
});

test('proveedor «ninguno» (o desconocido): no envía nada, ni con consentimiento ni con cliente', () => {
  for (const proveedor of ['ninguno', 'otro', undefined, null, '']) {
    const c = clienteFalso();
    const t = crearTelemetria({ proveedor, cliente: () => c.cliente });
    t.consentir();
    assert.equal(t.consentido(), false, String(proveedor));
    t.rastrear(JOURNEY, 'ayuda').alIniciar();
    assert.equal(t.enviar(EVENTOS.iniciado, { journey: 'J-01', modo: 'ayuda' }), false);
    assert.deepEqual(c.llamadas, [], String(proveedor));
  }
});

test('«Nunca se envían valores tipeados»: lo que no está en la lista de propiedades no llega a capture, venga de donde venga', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  const s = t.rastrear(JOURNEY, 'ayuda');
  s.alPaso({ indice: 1, ancla: 'sel-comprador', evento: 'cambio', ms: 900, valor: 'SECRETO-123', value: 'SECRETO-123', texto: 'SECRETO-123', visto: 'SECRETO-123', persona: 'Marta', cita: 'SECRETO-123' });
  s.alAbandonar({ pasos: [], valor: 'SECRETO-123' });
  assert.equal(c.capturas().length, 2);
  assert.doesNotMatch(JSON.stringify(c.llamadas), /SECRETO|Marta/);
  for (const { props } of c.capturas()) {
    assert.deepEqual(Object.keys(props).filter((k) => !['journey', 'modo', 'paso', 'ancla', 'ms'].includes(k)), []);
  }
});

test('sanear: propiedades inválidas se omiten y un evento sin journey o modo válido no sale', () => {
  const esquema = { journey: 'journey', modo: 'modo', paso: 'paso', ancla: 'ancla', ms: 'ms' };
  assert.deepEqual(sanear({ journey: 'J-01', modo: 'ayuda', paso: 2.7, ancla: 'con espacios y secretos', ms: -5, extra: 1 }, esquema), { journey: 'J-01', modo: 'ayuda' });
  assert.deepEqual(sanear({ journey: 'J-01', modo: 'ayuda', paso: 0, ms: 1.6 }, esquema), { journey: 'J-01', modo: 'ayuda', ms: 2 });
  assert.equal(sanear({ journey: 'otro', modo: 'ayuda' }, esquema), null);
  assert.equal(sanear({ journey: 'J-01', modo: 'cualquiera' }, esquema), null);
  assert.equal(sanear({ journey: 'J-01', modo: 'ayuda', ancla: 'x'.repeat(200) }, esquema).ancla, undefined);
  assert.equal(sanear(null, esquema), null);
});

test('la grabación de sesión no se toca: de todo el cliente solo se llama capture', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  const s = t.rastrear(JOURNEY, 'ayuda');
  s.alIniciar();
  s.alPaso({ indice: 0, ancla: 'btn-nuevo-pedido', evento: 'click', ms: 5 });
  s.alAbandonar({ pasos: [] });
  resultadoMision(t, { journey: 'J-01', resultado: 'aprobada', duracion_s: 5 });
  assert.deepEqual([...new Set(c.llamadas.map(([m]) => m))], ['capture']);
});

// ── v0.4 endurecido (S12) ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('A2 · retirar() siempre gana, también con una función de consentimiento, hasta que se vuelva a consentir()', () => {
  const c = clienteFalso();
  const t = fabrica(c, { consentimiento: () => true });
  const s = t.rastrear(JOURNEY, 'ayuda');
  s.alIniciar();
  assert.equal(c.capturas().length, 1, 'la aplicación consintió con su función');
  t.retirar();
  assert.equal(t.consentido(), false);
  s.alIniciar();
  t.configurar({ consentimiento: () => true });
  s.alIniciar();
  assert.equal(c.capturas().length, 1, 'ni siquiera cambiando la función');
  t.consentir();
  assert.equal(t.consentido(), true);
  s.alIniciar();
  assert.equal(c.capturas().length, 2);
  // consentir() no pasa por encima de una función que dice que no.
  const d = clienteFalso();
  const u = fabrica(d, { consentimiento: () => false });
  u.retirar();
  assert.equal(u.consentir(), false);
  u.rastrear(JOURNEY, 'ayuda').alIniciar();
  assert.deepEqual(d.llamadas, []);
});

test('A3 · si la persona se dio de baja en PostHog, cualquier valor verdadero (no solo true) corta el envío; falso sigue', () => {
  for (const baja of [1, 'sí', 'false', {}, [], Symbol.for('x')]) {
    const c = clienteFalso({ has_opted_out_capturing: () => baja });
    const t = fabrica(c);
    t.consentir();
    t.rastrear(JOURNEY, 'ayuda').alIniciar();
    assert.deepEqual(c.llamadas, [], String(String(baja)));
  }
  for (const noBaja of [false, 0, '', null, undefined]) {
    const c = clienteFalso({ has_opted_out_capturing: () => noBaja });
    const t = fabrica(c);
    t.consentir();
    t.rastrear(JOURNEY, 'ayuda').alIniciar();
    assert.equal(c.capturas().length, 1, String(noBaja));
  }
  const falla = clienteFalso({ has_opted_out_capturing: () => { throw new Error('PostHog falló'); } });
  const t = fabrica(falla);
  t.consentir();
  assert.doesNotThrow(() => t.rastrear(JOURNEY, 'ayuda').alIniciar());
  assert.deepEqual(falla.llamadas, [], 'si no se puede saber si se dio de baja, no se envía');
});

test('A4 · el evento de la misión sin un resultado válido no sale (journey y modo no bastan)', () => {
  for (const resultado of [undefined, null, '', 'quizás', 'APROBADA', 'aprobada ', 3, true, {}, []]) {
    const c = clienteFalso();
    const t = fabrica(c);
    t.consentir();
    assert.equal(resultadoMision(t, { journey: 'J-01', resultado, duracion_s: 5 }), false, String(resultado));
    assert.deepEqual(c.llamadas, [], String(resultado));
  }
  for (const resultado of ['aprobada', 'no_cumple', 'no_es_lo_que_quiero']) {
    const c = clienteFalso();
    const t = fabrica(c);
    t.consentir();
    assert.equal(resultadoMision(t, { journey: 'J-01', resultado, duracion_s: 5 }), true, resultado);
    assert.equal(c.capturas()[0].props.resultado, resultado);
  }
  // Un resultado sin duración válida sale igual, sin la duración.
  const c = clienteFalso();
  const t = fabrica(c);
  t.consentir();
  resultadoMision(t, { journey: 'J-01', resultado: 'aprobada', duracion_s: 'mucho' });
  assert.deepEqual(c.capturas()[0].props, { journey: 'J-01', modo: 'mision', resultado: 'aprobada' });
});

test('configurar({ consentimiento }): una función da el consentimiento sin consentir(), y null vuelve a depender de consentir()', () => {
  const c = clienteFalso();
  const t = fabrica(c);
  const s = t.rastrear(JOURNEY, 'ayuda');
  s.alIniciar();
  assert.equal(c.capturas().length, 0, 'sin función ni consentir(): nada');
  t.configurar({ consentimiento: () => true });
  assert.equal(t.consentido(), true);
  s.alIniciar();
  assert.equal(c.capturas().length, 1);
  t.configurar({ consentimiento: null });
  assert.equal(t.consentido(), false, 'sin función vale lo que se concedió con consentir(): nada');
  s.alIniciar();
  assert.equal(c.capturas().length, 1);
  t.configurar({});
  t.configurar({ consentimiento: undefined });
  assert.equal(t.consentido(), false, 'undefined no cambia nada');
  t.consentir();
  s.alIniciar();
  assert.equal(c.capturas().length, 2);
  // Una función nueva reemplaza a la anterior.
  t.configurar({ consentimiento: () => false });
  s.alIniciar();
  assert.equal(c.capturas().length, 2);
});
