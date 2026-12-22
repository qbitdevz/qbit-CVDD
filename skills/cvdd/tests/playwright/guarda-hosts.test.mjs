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

// IPv4-compatible IPv6 («::a.b.c.d», deprecated) and NAT64 («64:ff9b::/96»): the embedded IPv4 is the machine.
// The WHATWG parser writes «[::127.0.0.1]» as «[::7f00:1]» and «[64:ff9b::127.0.0.1]» as «[64:ff9b::7f00:1]».
const FORMAS_127 = [
  'http://[::127.0.0.1]:4173', 'http://[::7f00:1]:4173', 'http://[::7F00:1]:4173',
  'http://[64:ff9b::127.0.0.1]:4173', 'http://[64:ff9b::7f00:1]:4173', 'http://[64:ff9b:0:0:0:0:7f00:1]:4173', 'http://[64:FF9B::7F00:1]:4173',
];
const FORMAS_10 = ['http://[::10.0.0.5]', 'http://[::a00:5]', 'http://[64:ff9b::10.0.0.5]', 'http://[64:ff9b::a00:5]', 'http://[64:ff9b:0:0:0:0:a00:5]'];

test('S4: IPv6 compatible con IPv4 y NAT64 son la misma máquina que el IPv4 declarado (y al revés)', () => {
  for (const e of FORMAS_127) {
    no(e, 'http://127.0.0.1:4173');
    no(e, '127.0.0.1');
  }
  for (const e of FORMAS_10) no(e, 'http://10.0.0.5:8080');
  for (const p of ['[::127.0.0.1]', 'http://[::7f00:1]', '[64:ff9b::127.0.0.1]', 'http://[64:ff9b::7f00:1]:4173']) {
    no('http://127.0.0.1:4173', p);
    no('http://[::ffff:127.0.0.1]', p);
  }
  no('http://10.0.0.5:8080', '[::10.0.0.5]');
  no('http://10.0.0.5:8080', '[64:ff9b::a00:5]');
  // Each form is the same machine as the others, so declaring one refuses the rest.
  no('http://[64:ff9b::7f00:1]', '[::127.0.0.1]');
  no('http://[::7f00:1]', '[64:ff9b::127.0.0.1]');
});

test('S4: una declaración IPv6 compatible o NAT64 válida sigue dejando pasar staging y otras máquinas', () => {
  si('https://staging.example.com', ['[::127.0.0.1]', '[64:ff9b::10.0.0.5]']);
  si('http://10.0.0.6:8080', '[::10.0.0.5]');
  si('http://[64:ff9b::a00:6]', 'http://10.0.0.5:8080');
  si('http://[2001:db8::7f00:1]', 'http://127.0.0.1');
  si('http://[64:ff9c::7f00:1]', 'http://127.0.0.1');
});

test('S4: sin declaración, las formas que embeben 127.x valen como entorno local y las demás se niegan', () => {
  for (const e of FORMAS_127) si(e, undefined);
  si('http://[::127.1.2.3]', undefined);
  si('http://[64:ff9b::127.255.255.254]', undefined);
  for (const e of FORMAS_10) no(e, undefined);
  no('http://[::192.168.1.1]', undefined);
  no('http://[64:ff9b::8.8.8.8]', undefined);
  no('http://[64:ff9c::7f00:1]', undefined);
});

test('S4: «[::1]» y «[::]» se comportan como antes', () => {
  si('http://[::1]:4173', undefined);
  si('http://[0:0:0:0:0:0:0:1]', undefined);
  no('http://[::]:4173', undefined);
  si('http://[::1]:4173', 'http://127.0.0.1:4173');
  no('http://[::1]:4173', '[::1]');
  si('http://127.0.0.1:4173', '[::1]');
  si('http://[::]:4173', '[::1]');
  no('http://[::]:4173', '[::]');
  si('http://[::1]:4173', '[::]');
});

// --- cvdd-restantes S5 ---

// Verifier regression tests. Adjusted for (c): SIIT «::ffff:0:» is now read as its IPv4, so «[::ffff:0:a00:5]»
// moved from the «not IPv4» list to «IPv4» (declared 10.0.0.5 refuses it), and «[::ffff:0:7f00:1]» (loopback) moved
// from «refused with nothing declared» to «allowed with nothing declared».
test('S4: prefijos vecinos de NAT64 y SIIT no se leen como IPv4 (como antes)', () => {
  for (const e of ['http://[64:ff9b:1::a00:5]', 'http://[64:ff9a::a00:5]', 'http://[64:ff9b::1:a00:5]', 'http://[::1:a00:5]', 'http://[1::a00:5]']) {
    si(e, 'http://10.0.0.5');
    no(e, undefined);
  }
  no('http://[::ffff:0:a00:5]', 'http://10.0.0.5');
  no('http://[::ffff:0:a00:5]', undefined);
  for (const e of ['http://[64:ff9b:1::7f00:1]', 'http://[64:ff9a::7f00:1]']) no(e, undefined);
  si('http://[::ffff:0:7f00:1]', undefined);
});
test('S4: formas con ceros a la izquierda y mayúsculas', () => {
  for (const e of ['http://[0:0:0:0:0:0:a00:5]', 'http://[0000:0000::0a00:0005]', 'http://[0064:ff9b:0000::a00:5]', 'http://[64:FF9B::A00:5]']) no(e, 'http://10.0.0.5:8080');
  si('http://[::0.0.0.1]', undefined);
  no('http://[::0.0.0.1]', '[::1]');
});

// (a) A production declaration inside 0.0.0.0/8 is not a reachable machine: invalid, fail closed for every environment.
test('S5a: una declaración de producción dentro de 0.0.0.0/8 es inválida y niega todos los entornos', () => {
  const DECLARACIONES = [
    '0.0.0.5', 'http://0.0.0.5:8080', '0.0.0.0', '0', 'http://0.255.255.255',
    '[::0.0.0.5]', '[::5]', 'http://[::5]:3000', '[::ff:ffff]', '[::ffff:0.0.0.5]', '[::ffff:0:5]', '[::ffff:0:0]',
    '[64:ff9b::5]', '[64:ff9b::0.0.0.5]', '[64:ff9b::a:5]', '[64:ff9b::ff:ffff]',
    '[::ffff:0:0:5]', '[::ffff:0:0:0]',
  ];
  for (const p of DECLARACIONES) {
    for (const e of ['https://staging.example.com', 'http://localhost:4173', 'http://127.0.0.1:4173', 'http://[::1]:4173', 'http://10.0.0.5', 'http://0.0.0.5']) no(e, p);
    no('http://[::0.0.0.5]', p);
    no('http://[64:ff9b::5]', p);
  }
  no('https://staging.example.com', ['https://pedidos.example.com', '0.0.0.5']);
});

test('S5a: un entorno dentro de 0.0.0.0/8 se sigue negando sin declaración', () => {
  for (const e of ['http://0.0.0.5', 'http://0.0.0.0:4173', 'http://[::0.0.0.5]', 'http://[::5]', 'http://[64:ff9b::5]', 'http://[::ffff:0.0.0.5]']) no(e, undefined);
});

test('S5a: lo vecino de 0.0.0.0/8 sigue siendo una declaración válida', () => {
  si('https://staging.example.com', ['1.0.0.5', '[64:ff9b::100:5]', '[::100:5]', '[::1:0:5]', '[2001:db8::5]', '[::1]', '[::]']);
  si('http://[::0.0.0.5]', ['1.0.0.5']);
  no('http://[::1.0.0.5]', '1.0.0.5');
  no('http://1.0.0.5', '[::100:5]');
  si('http://[::]:4173', '[::1]');
  no('http://[::1]:4173', '[::1]');
});

// (c) SIIT «::ffff:0:a.b.c.d» («::ffff:0:a00:5» as the WHATWG parser writes it) is its embedded IPv4, like «::ffff:».
test('S5c: SIIT «::ffff:0:» es la misma máquina que el IPv4 declarado (y al revés)', () => {
  for (const e of ['http://[::ffff:0:10.0.0.5]', 'http://[::ffff:0:a00:5]', 'http://[::FFFF:0:A00:5]', 'http://[0:0:0:0:ffff:0:a00:5]']) {
    no(e, 'http://10.0.0.5:8080');
    no(e, '10.0.0.5');
    no(e, undefined);
    si(e, 'https://pedidos.example.com');
  }
  no('http://10.0.0.5', '[::ffff:0:10.0.0.5]');
  no('http://10.0.0.5', 'http://[::ffff:0:a00:5]');
  no('http://[::ffff:10.0.0.5]', '[::ffff:0:a00:5]');
  no('http://[64:ff9b::a00:5]', '[::ffff:0:a00:5]');
  no('http://[::ffff:0:a00:5]', '[64:ff9b::10.0.0.5]');
  si('http://10.0.0.6', '[::ffff:0:a00:5]');
  si('https://staging.example.com', ['[::ffff:0:10.0.0.5]', '[::ffff:0:a00:5]']);
});

test('S5c: SIIT que embebe 127.x vale como entorno local sin declaración y como la máquina 127.x con declaración', () => {
  for (const e of ['http://[::ffff:0:127.0.0.1]:4173', 'http://[::ffff:0:7f00:1]:4173', 'http://[::FFFF:0:7F00:1]']) {
    si(e, undefined);
    no(e, 'http://127.0.0.1:4173');
  }
  si('http://[::ffff:0:127.255.255.254]', undefined);
  no('http://127.0.0.1:4173', '[::ffff:0:7f00:1]');
});

test('S5c: los prefijos vecinos de SIIT no cambian', () => {
  for (const e of ['http://[::ffff:1:a00:5]', 'http://[::ffff:0:0:a00:5]', 'http://[::fffe:0:a00:5]', 'http://[1::ffff:0:a00:5]', 'http://[::ffff:0:1:a00:5]', 'http://[::ffff:0:a00:5:1]']) {
    si(e, 'http://10.0.0.5');
    no(e, undefined);
  }
  for (const e of ['http://[::ffff:1:7f00:1]', 'http://[::ffff:0:0:7f00:1]', 'http://[::fffe:0:7f00:1]']) no(e, undefined);
});
