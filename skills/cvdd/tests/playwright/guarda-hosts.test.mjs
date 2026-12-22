// Production guard: IPv4-mapped IPv6, trailing dots and single-label hosts (S6, docs/cvdd.md §7.2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProduccionError, verificarNoProduccion } from '../../scripts/playwright/siembra.mjs';

const E = {};
const no = (entorno, produccion) => assert.throws(() => verificarNoProduccion(entorno, { produccion, env: E }), ProduccionError, `${entorno} | ${produccion}`);
const si = (entorno, produccion) => assert.doesNotThrow(() => verificarNoProduccion(entorno, { produccion, env: E }), `${entorno} | ${produccion}`);

test('S6: IPv6 mapeada a IPv4 es la misma máquina que el IPv4 declarado (y al revés)', () => {
  for (const e of ['http://[::ffff:127.0.0.1]:4173', 'http://[::ffff:7f00:1]:4173', 'http://[::FFFF:7F00:1]:4173']) {
    no(e, 'http://127.0.0.1:4173');
    no(e, '127.0.0.1');
  }
  no('http://127.0.0.1:4173', 'http://[::ffff:127.0.0.1]:4173');
  no('http://127.0.0.1:4173', '[::ffff:7f00:1]');
  no('http://10.0.0.5:8080', 'http://[::ffff:10.0.0.5]');
  no('http://[::ffff:a00:5]', 'http://10.0.0.5');
  // Mapped but not declared: it is its IPv4, so a non-loopback one is refused without declaration.
  no('http://[::ffff:10.0.0.5]', undefined);
  si('http://[::ffff:127.0.0.1]:4173', undefined);
  si('http://[::ffff:10.0.0.5]', 'https://pedidos.example.com');
});

test('S6: todos los puntos finales del host se ignoran, no solo uno', () => {
  const P = 'https://pedidos.example.com';
  for (const e of ['https://pedidos.example.com..', 'https://PEDIDOS.example.com...:8443/x', 'pedidos.example.com..']) no(e, P);
  no('https://pedidos.example.com', 'https://pedidos.example.com..');
  si('https://staging.example.com..', P);
});

test('S6: producción de una sola palabra o con guion bajo vale si se escribe como URL http(s)', () => {
  no('http://app-prod:3000', 'http://app-prod:3000');
  no('http://app-prod:3000/x', 'https://app-prod');
  no('https://intranet', 'https://intranet');
  no('https://INTRANET.', 'http://intranet:8080');
  no('https://pedidos_api.example.com', 'https://pedidos_api.example.com');
  no('https://pedidos_api.example.com', 'pedidos_api.example.com');
  si('https://staging.example.com', ['http://app-prod:3000', 'https://intranet', 'https://pedidos_api.example.com']);
  si('http://localhost:4173', 'http://app-prod:3000');
});

test('S6: una palabra suelta sin esquema sigue siendo una declaración inválida', () => {
  for (const p of ['yes', 'prod', 'garbage', 'app-prod:3000', 'intranet']) {
    no('https://staging.example.com', p);
    no('http://localhost:4173', p);
  }
});

test('S6: un entorno de una sola palabra sin declaración se niega', () => {
  no('http://app-prod:3000', undefined);
  no('https://intranet', undefined);
});
