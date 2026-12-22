// v0.3 · Transporte del resultado desde el navegador (docs/cvdd.md §7.2): el enlace de la misión lleva el receptor, la clave y
// el espacio en el fragmento (#…), el runtime POSTea el resultado y, pase lo que pase, ofrece descargarlo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enviarResultado, esReceptorPermitido, fechaLocal, leerTransporte, nombreArchivoResultado } from '../../runtime/transporte.mjs';

test('fechaLocal: fecha con hora y zona, a los segundos, como en §8.2', () => {
  const d = new Date('2026-04-02T18:20:00.789Z');
  const f = fechaLocal(d);
  assert.match(f, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  assert.equal(new Date(f).getTime(), Math.floor(d.getTime() / 1000) * 1000, 'es el mismo instante');
  // Con la zona de Argentina (UTC-3): 15:20 del mismo día.
  assert.equal(fechaLocal(d, -180), '2026-04-02T15:20:00-03:00');
  assert.equal(fechaLocal(new Date('2026-04-02T01:05:09Z'), 330), '2026-04-02T06:35:09+05:30');
  assert.equal(fechaLocal(new Date('2026-04-02T01:05:09Z'), 0), '2026-04-02T01:05:09+00:00');
  assert.equal(fechaLocal(new Date('2026-04-02T01:00:00Z'), -180), '2026-04-01T22:00:00-03:00', 'cruza la medianoche');
});

test('leerTransporte: receptor, clave y espacio salen del fragmento del enlace, nunca de la consulta', () => {
  const hash = '#cvdd-receptor=http%3A%2F%2F127.0.0.1%3A41233&cvdd-token=abc_DEF-123&cvdd-espacio=J-01-1';
  assert.deepEqual(leerTransporte(hash), { receptor: { url: 'http://127.0.0.1:41233', token: 'abc_DEF-123' }, espacio: 'J-01-1' });
  assert.deepEqual(leerTransporte(''), { receptor: null, espacio: null });
  assert.deepEqual(leerTransporte('#otra-cosa'), { receptor: null, espacio: null });
  // Sin la clave no hay receptor: no se manda nada sin autenticar.
  assert.deepEqual(leerTransporte('#cvdd-receptor=http%3A%2F%2F127.0.0.1%3A5'), { receptor: null, espacio: null });
  // El receptor se reduce a su origen.
  assert.equal(leerTransporte('#cvdd-receptor=http%3A%2F%2F127.0.0.1%3A5%2Fotra%2Fruta%3Fx%3D1&cvdd-token=t').receptor.url, 'http://127.0.0.1:5');
  assert.equal(leerTransporte(`#cvdd-token=${'a'.repeat(300)}&cvdd-receptor=http%3A%2F%2F127.0.0.1%3A5`).receptor, null, 'clave demasiado larga');
  assert.equal(leerTransporte(`#cvdd-espacio=${'e'.repeat(300)}`).espacio, null, 'espacio demasiado largo');
});

test('esReceptorPermitido: solo una dirección local o privada; nunca un sitio de internet ni un usuario en la URL', () => {
  for (const ok of ['http://127.0.0.1:5000', 'http://localhost:5000', 'http://[::1]:5000', 'http://10.1.2.3:80', 'http://192.168.0.7:9000', 'http://172.16.0.1:1', 'http://172.31.255.254:1', 'http://127.5.5.5:8']) {
    assert.equal(esReceptorPermitido(ok), true, ok);
  }
  for (const no of ['https://evil.example', 'http://evil.example:5000', 'http://8.8.8.8', 'http://172.32.0.1', 'http://172.15.0.1', 'http://u:p@127.0.0.1:5', 'ftp://127.0.0.1', 'javascript:alert(1)', 'no es una url', '', 'http://127.0.0.1.evil.example', 'http://localhost.evil.example', 'http://0.0.0.0:5']) {
    assert.equal(esReceptorPermitido(no), false, no);
  }
  assert.equal(leerTransporte('#cvdd-receptor=https%3A%2F%2Fevil.example&cvdd-token=t&cvdd-espacio=x').receptor, null);
});

test('nombreArchivoResultado: cvdd-resultado-<journey>-<fecha>.json', () => {
  assert.equal(nombreArchivoResultado({ journey: 'J-01', fecha: '2026-04-02T15:20:00-03:00' }), 'cvdd-resultado-J-01-2026-04-02.json');
});

function falsoFetch(respuesta) {
  const llamadas = [];
  const f = async (url, opciones) => {
    llamadas.push({ url, opciones });
    if (respuesta instanceof Error) throw respuesta;
    return { ok: respuesta.status < 300, status: respuesta.status, json: async () => respuesta.json };
  };
  f.llamadas = llamadas;
  return f;
}

test('enviarResultado: POST /resultado con la clave en Authorization y el resultado como JSON', async () => {
  const f = falsoFetch({ status: 201, json: { ok: true, archivo: 'cvdd/aceptaciones/2026-04-02-J-01.json' } });
  const r = await enviarResultado({ receptor: 'http://127.0.0.1:5000', token: 'clave', resultado: { journey: 'J-01' }, fetchFn: f });
  assert.deepEqual(r, { ok: true, archivo: 'cvdd/aceptaciones/2026-04-02-J-01.json' });
  const [{ url, opciones }] = f.llamadas;
  assert.equal(url, 'http://127.0.0.1:5000/resultado');
  assert.equal(opciones.method, 'POST');
  assert.equal(opciones.headers.authorization, 'Bearer clave');
  assert.equal(opciones.headers['content-type'], 'application/json');
  assert.equal(opciones.body, '{"journey":"J-01"}');
  assert.equal(opciones.credentials, 'omit');
});

test('enviarResultado: un rechazo del receptor trae su motivo; sin red, un mensaje claro; sin respuesta a tiempo, también', async () => {
  const no = await enviarResultado({ receptor: 'http://127.0.0.1:5000', token: 't', resultado: {}, fetchFn: falsoFetch({ status: 422, json: { ok: false, error: 'J-01 venció.' } }) });
  assert.deepEqual(no, { ok: false, motivo: 'J-01 venció.' });
  const raro = await enviarResultado({ receptor: 'http://127.0.0.1:5000', token: 't', resultado: {}, fetchFn: falsoFetch({ status: 500, json: null }) });
  assert.deepEqual(raro, { ok: false, motivo: 'el receptor respondió HTTP 500' });
  const red = await enviarResultado({ receptor: 'http://127.0.0.1:5000', token: 't', resultado: {}, fetchFn: falsoFetch(new TypeError('fetch failed')) });
  assert.deepEqual(red, { ok: false, motivo: 'no se pudo conectar con el receptor' });
  const colgado = await enviarResultado({ receptor: 'http://127.0.0.1:5000', token: 't', resultado: {}, tiempoMs: 30, fetchFn: (url, { signal }) => new Promise((_, rechazar) => signal.addEventListener('abort', () => rechazar(Object.assign(new Error('aborted'), { name: 'AbortError' })))) });
  assert.deepEqual(colgado, { ok: false, motivo: 'el receptor no respondió a tiempo' });
});
