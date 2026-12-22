// Pure translation of a journey (docs/cvdd.md §5) into the plan the Playwright runner executes
// (mode `test`, §7). No Playwright import here, so it is unit-testable with node --test.

// §5.2: `ancla` is the value of the data-cvdd-id attribute. Never a CSS class, element id or DOM path.
export function selectorAncla(ancla) {
  return `[data-cvdd-id="${String(ancla).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

// What contract text the journey covers, e.g. "REQ-03 · RN-02" (just "RN-02" when the rules are the
// project's own: `contrato.req` is optional there).
export function citaContrato(journey) {
  return [journey.contrato.req, ...journey.contrato.rn].filter(Boolean).join(' · ');
}

// Test title: cites the journey id and the REQ/RN it covers (acceptance tests that cite the contract).
export function tituloTest(journey) {
  return `${journey.id} · ${journey.titulo} · ${citaContrato(journey)}`;
}

// A journey `ruta` is a path of the site under test, never an address (docs/cvdd.md §5.1). `cvdd lint`
// rejects «//host/» and «/\host/»; this is the second layer: whatever reaches the runner is cut down
// to a path, so «//pedidos.example.com/» becomes «/pedidos.example.com/» on the same host instead of
// sending the browser to another machine. Tabs and newlines go first: the URL parser drops them, so
// «/<tab>/host» would read as «//host».
export function rutaDelSitio(ruta) {
  const r = String(ruta ?? '/').replace(/[\t\n\r]/g, '');
  return `/${r.replace(/^[\\/]+/, '')}`;
}

// The `acceso` the seeding adapter returns has to be an absolute URL (the runner opens it and checks it
// against production). Returns the parsed URL or throws the clear message.
export function accesoAbsoluto(acceso) {
  try {
    return new URL(acceso);
  } catch {
    throw new Error(`el acceso devuelto por la siembra no es una URL absoluta: «${acceso}»`);
  }
}

// Start URL: the journey's `ruta` (default "/") resolved against the tenant `acceso` returned by the
// seeding adapter. Query parameters of `acceso` (e.g. ?tenant=<id>) are kept unless `ruta` sets them.
// Without `acceso` the ruta is used as is, as a path (the runner resolves it against the environment).
// The result always stays on the origin of `acceso`: `rutaDelSitio` guarantees it (the cut-down path starts
// with a single «/» followed by anything but «/» or «\», so it can never be read as «//host»); an exhaustive
// test over hostile character combinations pins that guarantee, so there is no second origin check here.
export function urlInicio(ruta, acceso) {
  const r = rutaDelSitio(ruta);
  if (acceso === undefined || acceso === null) return r;
  const base = accesoAbsoluto(acceso);
  const url = new URL(r, base);
  for (const [k, v] of base.searchParams) if (!url.searchParams.has(k)) url.searchParams.set(k, v);
  return url.href;
}

export function traducirJourney(journey) {
  const pasos = journey.pasos.map((p, i) => ({
    n: i + 1,
    accion: p.evento,
    ancla: p.ancla,
    selector: selectorAncla(p.ancla),
    ...(p.evento === 'cambio' ? { valor: String(p.valor) } : {}),
    dice: p.dice,
  }));
  const comprobaciones = [];
  for (const c of journey.comprobacion ?? []) {
    for (const tipo of ['contiene', 'no_contiene']) {
      if (typeof c[tipo] === 'string') {
        comprobaciones.push({ n: comprobaciones.length + 1, tipo, ancla: c.ancla, selector: selectorAncla(c.ancla), texto: c[tipo] });
      }
    }
  }
  return {
    id: journey.id,
    titulo: tituloTest(journey),
    cita: citaContrato(journey),
    req: journey.contrato.req,
    rn: [...journey.contrato.rn],
    version: journey.contrato.version,
    ruta: journey.ruta ?? '/',
    pasos,
    comprobaciones,
  };
}

// Message shown when a check fails: it names the journey and the rule that stopped holding.
export function mensajeComprobacion(plan, c) {
  const que = c.tipo === 'contiene' ? 'tenía que contener' : 'no tenía que contener';
  return `${plan.id} (${plan.cita}): «${c.ancla}» ${que} «${c.texto}» en pantalla. La regla ${plan.rn.join(', ')} ya no se cumple como el cliente la aprobó.`;
}

export function mensajePaso(plan, p, detalle) {
  return `${plan.id} (${plan.cita}): paso ${p.n} — ${detalle} «${p.ancla}».`;
}

// Problems that make a plan unrunnable. A journey with no usable check would pass without
// proving any rule, so the runner turns these into a failing test.
export function problemasPlan(plan) {
  const problemas = [];
  if (plan.comprobaciones.length === 0) {
    problemas.push(`${plan.id}: no tiene ninguna comprobación con «contiene» o «no_contiene»; sin comprobación el test no prueba ninguna regla.`);
  }
  return problemas;
}
