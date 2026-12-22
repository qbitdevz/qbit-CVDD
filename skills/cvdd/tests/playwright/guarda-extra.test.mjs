// Regression suite from the independent verification of the production guard (S6, docs/cvdd.md §7.2).
// Only change from the verifier's original: `http://[::ffff:127.0.0.1]` with nothing declared is now
// `si` (it is read as its IPv4 127.0.0.1, loopback), see docs/cvdd.md §7.2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProduccionError, verificarNoProduccion } from '../../scripts/playwright/siembra.mjs';
import { urlInicio } from '../../scripts/playwright/traducir.mjs';
const E = {};
const no = (entorno, produccion) => assert.throws(() => verificarNoProduccion(entorno, { produccion, env: E }), ProduccionError, `${entorno} | ${produccion}`);
const si = (entorno, produccion) => assert.doesNotThrow(() => verificarNoProduccion(entorno, { produccion, env: E }), `${entorno} | ${produccion}`);

test('S6/B1: formas que el navegador normaliza a producción', () => {
  const P = 'https://pedidos.example.com';
  for (const e of ['http:/\\pedidos.example.com', 'https:///pedidos.example.com', '//pedidos.example.com', 'https://pedi\tdos.example.com',
    'https://u:p@PEDIDOS.example.com.:8443/x', 'https://pedidos%2Eexample.com', 'https://pedidos。example.com', 'pedidos.example.com:443',
    'https://staging.example.com@pedidos.example.com', 'blob:https://pedidos.example.com/x', 'ws://pedidos.example.com']) no(e, P);
});
test('S6: IDN y formas alternativas de IPv4 coinciden con la declaración', () => {
  no('https://pedidos.xn--and-6ma2c.example', 'https://pedidos.ñandú.example');
  no('https://PEDIDOS.ÑANDÚ.example', 'pedidos.xn--and-6ma2c.example');
  for (const [e, p] of [['http://10.0.0.5:8080', '0xa.5'], ['http://167772165', '10.0.0.5'], ['http://0x0a.0.0.5', '167772165'], ['http://[2001:db8:0::1]', '[2001:db8::1]']]) no(e, p);
});
test('S6/B2: más declaraciones mal formadas cierran la guarda', () => {
  for (const p of ['"https://pedidos.example.com"', 'ftp://pedidos.example.com', 'https://pedidos..example.com', 'prod', ['ok.example', null], { url: 'x' }]) no('https://staging.example.com', p);
});
test('S6: sin declaración solo pasa lo local', () => {
  for (const e of ['http://0x7f.1:4173', 'http://127.1', 'http://[::1]:4173', 'http://[::ffff:127.0.0.1]']) si(e, undefined);
  for (const e of ['http://0.0.0.0:4173', 'https://staging.example.com']) no(e, undefined);
});
test('S6: una ruta del journey no puede sacar al navegador del entorno', () => {
  for (const ruta of ['//pedidos.example.com/', '/\\pedidos.example.com/']) {
    assert.equal(new URL(urlInicio(ruta, 'http://127.0.0.1:4173/?tenant=x')).host, '127.0.0.1:4173', ruta);
  }
});
