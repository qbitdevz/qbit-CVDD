// Demo app of Distribuidora Norte: only what journey J-01 needs (docs/cvdd.md Annex A.2).
// Rule RN-02 (BCDD contract v2): when an order makes the buyer exceed their credit limit,
// it is held until the manager approves or rejects it.
//
// State lives in memory and in localStorage (one key per tenant). The data comes from the
// tenant created by the seeding adapter (?tenant=<id> → GET /api/tenants/<id>); without a
// tenant the app uses DATOS_DEMO so it can also be tried by hand.

export const DATOS_DEMO = {
  vendedor: 'Lucas Ferreyra',
  comprador: [
    { nombre: 'Almacén Sur', credito_disponible: 50000 },
    { nombre: 'Kiosco Centro', credito_disponible: 200000 },
  ],
  producto: { nombre: 'Harina 000 x 25 kg', stock: 200, precio: 16000 },
  cantidad: 5,
};

const lista = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

export function formatearPesos(n) {
  return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// RN-02: the order is held when its total exceeds the buyer's available credit.
export function superaCredito(total, creditoDisponible) {
  return total > creditoDisponible;
}

async function cargarDatos() {
  const tenant = new URLSearchParams(location.search).get('tenant');
  if (!tenant) return { tenant: 'local', datos: DATOS_DEMO };
  const r = await fetch('/api/tenants/' + encodeURIComponent(tenant));
  if (!r.ok) throw new Error('No se encontró el espacio de prueba «' + tenant + '».');
  return { tenant, datos: await r.json() };
}

function cargarEstado(clave) {
  try {
    return JSON.parse(localStorage.getItem(clave)) ?? { pedidos: [] };
  } catch {
    return { pedidos: [] };
  }
}

async function iniciar() {
  const $ = (id) => document.querySelector('[data-cvdd-id="' + id + '"]');
  const { tenant, datos } = await cargarDatos();
  const compradores = lista(datos.comprador);
  const productos = lista(datos.producto);
  const cantidad = Number(datos.cantidad ?? 1);
  const clave = 'cvdd-demo:' + tenant;
  const estado = cargarEstado(clave);
  const borrador = { comprador: null, producto: null };

  document.getElementById('vendedor').textContent = 'Vendedor: ' + datos.vendedor;

  const opcion = (texto, valor = '') => Object.assign(document.createElement('option'), { textContent: texto, value: valor });
  $('sel-comprador').append(opcion('Elegí un comprador'), ...compradores.map((c) => opcion(c.nombre, c.nombre)));
  $('sel-producto').append(opcion('Elegí un producto'), ...productos.map((p) => opcion(p.nombre, p.nombre)));

  function pintar() {
    const total = borrador.producto ? borrador.producto.precio * cantidad : 0;
    document.getElementById('credito').textContent = borrador.comprador
      ? 'Crédito disponible: ' + formatearPesos(borrador.comprador.credito_disponible)
      : '';
    document.getElementById('resumen').textContent = borrador.producto
      ? cantidad + ' × ' + borrador.producto.nombre + ' — el pedido llega a ' + formatearPesos(total)
      : '';
    $('btn-enviar-pedido').disabled = !(borrador.comprador && borrador.producto);

    const ultimo = estado.pedidos.at(-1);
    $('estado-pedido').textContent = !ultimo
      ? 'Todavía no enviaste ningún pedido.'
      : ultimo.espera_encargado
        ? 'Esperando aprobación del encargado'
        : 'Enviado al depósito';

    const enDeposito = estado.pedidos.filter((p) => !p.espera_encargado);
    const ul = $('lista-deposito');
    ul.replaceChildren(
      ...(enDeposito.length
        ? enDeposito.map((p) => Object.assign(document.createElement('li'), { textContent: p.comprador + ' — ' + formatearPesos(p.total) }))
        : [Object.assign(document.createElement('li'), { textContent: 'Sin pedidos para preparar.' })]),
    );
  }

  $('btn-nuevo-pedido').addEventListener('click', () => {
    document.getElementById('formulario').hidden = false;
  });
  $('sel-comprador').addEventListener('change', (e) => {
    borrador.comprador = compradores.find((c) => c.nombre === e.target.value) ?? null;
    pintar();
  });
  $('sel-producto').addEventListener('change', (e) => {
    borrador.producto = productos.find((p) => p.nombre === e.target.value) ?? null;
    pintar();
  });
  $('btn-enviar-pedido').addEventListener('click', () => {
    const total = borrador.producto.precio * cantidad;
    estado.pedidos.push({
      comprador: borrador.comprador.nombre,
      total,
      espera_encargado: superaCredito(total, borrador.comprador.credito_disponible),
    });
    localStorage.setItem(clave, JSON.stringify(estado));
    pintar();
  });

  pintar();
}

iniciar().catch((e) => {
  document.getElementById('vendedor').textContent = e.message;
});
