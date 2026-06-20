/* ============================================================
   IEC · Compras — Solicitudes · CARRILES (swimlanes) + pedido abierto
   Lógica + datos mock. Sin framework, sin build.
   Reemplazar OBRAS por el back-end real; el render no cambia.
   ============================================================ */

/* ---------- Modelo de datos (MOCK) ----------
   obra:   { id, name, area, requester, client, created, state, note, pedidos[] }
   pedido: { rev, title, stage, when, msg, by, urgent, reason, lines[] }
     stage : 'solicitud' | 'proceso' | 'prov' | 'listo' | 'cancelado'
   line (ítem): { desig, qty, un, ot, asked:{prov,date}|null, price|null, consult[] }
     ot     : comentario de Oficina Técnica sobre el ítem (string) | null
     asked  : marcado "pedido al proveedor" (con proveedor + fecha) | null
     price  : precio cargado (string) | null  → ítem listo
     consult: hilo puntual con Oficina Técnica [{ by:'compras'|'tecnica', text, when }]
   Si un pedido no trae `lines`, se sintetizan desde sus contadores (synthLines).
------------------------------------------------------------ */
const OBRAS = [
  {
    id: 'nuevocentro', name: 'Edificio Nuevocentro', area: 'Oficina Técnica',
    requester: 'Téc. Gómez', client: 'Constructora del Centro S.A.', created: '28 may', state: 'activa',
    note: { text: 'obra con plazo ajustado — "iluminación de cocheras" marcada urgente, vence 17 jun.' },
    pedidos: [
      { rev: '00', title: 'Tomas e interruptores — planta 3', stage: 'solicitud', when: 'Hoy · 08:15',
        msg: 'Sumo el pedido de tomas del piso 3, lo necesito junto con lo demás.', by: 'Téc. Gómez',
        count: { total: 4 } },
      { rev: '02', title: 'Tablero general MT — recotizar', stage: 'proceso', when: 'Hoy · 09:40',
        msg: 'Cambió la potencia del transformador, recotizar el tablero completo por favor.', by: 'Téc. Gómez',
        count: { total: 6, priced: 0, asked: 0 } },
      { rev: '00', title: 'Iluminación de cocheras', stage: 'prov', when: 'Ayer · 16:10',
        msg: 'Esto es lo más urgente, va con fecha. Las luminarias tienen que ser para exterior (IP65). Necesito los precios sí o sí.', by: 'Téc. Gómez',
        urgent: { due: '17 jun' },
        lines: [
          { desig: 'Cable subterráneo 3×4 mm²', qty: '120', un: 'm', ot: null, asked: { prov: 'Electrocord', date: '12 jun' }, price: '$ 8.940/m', consult: [] },
          { desig: 'Caja estanca 100×100', qty: '14', un: 'u', ot: null, asked: { prov: 'Feyro', date: '12 jun' }, price: '$ 3.250/u', consult: [] },
          { desig: 'Artefacto LED 2×36W estanco', qty: '22', un: 'u', ot: 'confirmar grado IP65 (exterior)', asked: { prov: 'Feyro', date: '12 jun' }, price: null,
            consult: [
              { by: 'compras', text: 'Feyro pregunta la temperatura de color: ¿4000K (neutra) o 6500K (fría)? ¿Cuál cotizo?', when: '13 jun · 10:20' },
              { by: 'tecnica', text: 'Va 4000K, luz neutra para cocheras. Gracias.', when: '13 jun · 11:05' },
            ] },
          { desig: 'Caño rígido 3/4"', qty: '80', un: 'm', ot: null, asked: { prov: 'Electrocord', date: '12 jun' }, price: null, consult: [] },
          { desig: 'Disyuntor 2×25A', qty: '3', un: 'u', ot: null, asked: null, price: null, consult: [] },
          { desig: 'Bornera + accesorios de montaje', qty: 'global', un: '', ot: 'cantidad estimada, ajustar en obra', asked: null, price: null, consult: [] },
        ] },
      { rev: '01', title: 'Bandejas portacables — planta baja', stage: 'listo', when: '10 jun',
        count: { total: 5, priced: 5, asked: 5 } },
      { rev: '00', title: 'Acometida y medición', stage: 'listo', when: '28 may',
        msg: 'Primer pedido de la obra — el que la creó.', by: 'Téc. Gómez',
        count: { total: 3, priced: 3, asked: 3 } },
      { rev: '00', title: 'Grupo electrógeno de respaldo', stage: 'cancelado', when: '06 jun',
        reason: 'Cancelado por Gerencia — se decidió no cotizar.', count: { total: 2 } },
      { rev: '01', title: 'Cartelería exterior', stage: 'cancelado', when: '09 jun',
        reason: 'Trabado — el proveedor no responde, esperando definición.', count: { total: 1, asked: 1 } },
    ],
  },
  {
    id: 'ferreyra', name: 'Planta Logística Ferreyra', area: 'Oficina Técnica',
    requester: 'Téc. Ruiz', client: 'Logística del Centro', created: '04 jun', state: 'activa', note: null,
    pedidos: [
      { rev: '00', title: 'Canalización + bandejas nave 2', stage: 'solicitud', when: 'Ayer · 11:25',
        msg: 'Sin apuro, cuando puedas. Pero dejémoslo encaminado.', by: 'Téc. Ruiz', count: { total: 5 } },
      { rev: '00', title: 'Tablero seccional nave 1', stage: 'proceso', when: 'Hoy · 10:05', count: { total: 3, priced: 1, asked: 0 } },
      { rev: '00', title: 'Cableado de fuerza', stage: 'prov', when: '12 jun', count: { total: 2, priced: 0, asked: 2 } },
      { rev: '00', title: 'Luminarias LED galpón', stage: 'prov', when: '11 jun', count: { total: 1, priced: 0, asked: 1 } },
    ],
  },
  {
    id: 'barriojardin', name: 'Subestación Barrio Jardín', area: 'Gerencia',
    requester: 'Ing. Sosa', client: 'EPEC — licitación', created: '12 jun', state: 'activa', note: null,
    pedidos: [
      { rev: '00', title: 'Transformador 13,2 kV — alcance', stage: 'solicitud', when: 'Hace 3 d',
        msg: 'Necesito alcance y precio de referencia para la licitación.', by: 'Ing. Sosa', count: { total: 4 } },
      { rev: '00', title: 'Celdas de media tensión', stage: 'solicitud', when: 'Hace 3 d',
        msg: 'Sumar a la misma obra, va con lo anterior.', by: 'Ing. Sosa', count: { total: 3 } },
      { rev: '00', title: 'Malla de puesta a tierra', stage: 'proceso', when: 'Hace 2 d', count: { total: 5, priced: 1, asked: 0 } },
    ],
  },
  {
    id: 'hospital', name: 'Hospital Privado — ampliación', area: 'Oficina Técnica',
    requester: 'Téc. Vega', client: 'Hospital Privado SA', created: '02 jun', state: 'activa', note: null,
    pedidos: [
      { rev: '00', title: 'Tableros de piso 4 y 5', stage: 'listo', when: '07 jun', count: { total: 6, priced: 6, asked: 6 } },
      { rev: '01', title: 'UPS y tableros críticos', stage: 'listo', when: '09 jun', count: { total: 4, priced: 4, asked: 4 } },
    ],
  },
  {
    id: 'coopsur', name: 'Cooperativa Eléctrica Sur', area: 'Oficina Técnica',
    requester: 'Téc. Molina', client: 'Coop. Sur', created: '20 may', state: 'durmiendo',
    sleepInfo: 'pospuesta hasta 23 jun', note: null,
    pedidos: [ { rev: '00', title: 'Red BT barrio nuevo', stage: 'proceso', when: '20 may', count: { total: 8, priced: 2, asked: 0 } } ],
  },

  /* ---- archivadas (historial · tablero congelado) ---- */
  {
    id: 'malagueno', name: 'Galpón Industrial Malagueño', area: 'Oficina Técnica',
    requester: 'Téc. Pérez', client: 'Metalúrgica MGÑ', created: 'nov 2025', state: 'archivada',
    closedInfo: 'cerrada · nov 2025', note: null,
    pedidos: [
      { rev: '02', title: 'Tablero general + seccionales', stage: 'listo', when: '22 nov', count: { total: 6, priced: 6, asked: 6 } },
      { rev: '00', title: 'Iluminación nave + oficinas', stage: 'listo', when: '14 nov', count: { total: 4, priced: 4, asked: 4 } },
      { rev: '00', title: 'Puesta a tierra', stage: 'listo', when: '10 nov', count: { total: 5, priced: 5, asked: 5 } },
      { rev: '00', title: 'UPS sala servidores', stage: 'cancelado', when: '08 nov', reason: 'Cancelado — la obra cambió de alcance.', count: { total: 3 } },
    ],
  },
  {
    id: 'acacias', name: 'Edificio Las Acacias', area: 'Gerencia',
    requester: 'Ing. Sosa', client: 'Desarrollos Acacias', created: 'ago 2025', state: 'archivada',
    closedInfo: 'cerrada · ago 2025', note: null,
    pedidos: [
      { rev: '00', title: 'Acometida y medición', stage: 'listo', when: '20 ago', count: { total: 4, priced: 4, asked: 4 } },
      { rev: '01', title: 'Tableros por unidad', stage: 'listo', when: '24 ago', count: { total: 8, priced: 8, asked: 8 } },
    ],
  },
];

const STAGES = [
  { key: 'solicitud', n: 1, label: 'Solicitud' },
  { key: 'proceso',   n: 2, label: 'En proceso' },
  { key: 'prov',      n: 3, label: 'Esperando proveedor' },
  { key: 'listo',     n: 4, label: 'Precio listo' },
];
const SYN = ['Material principal', 'Tablero / gabinete', 'Conductores', 'Canalización', 'Protecciones', 'Accesorios de montaje', 'Iluminación', 'Puesta a tierra', 'Tomas y módulos'];

/* ---------- Estado de UI ---------- */
let TAB = 'oficial';
let SELECTED = 'nuevocentro';
let OPEN = null;                 // { obra, idx } del pedido abierto en el drawer
const FILTERS = { areas: new Set(), urgent: false, q: '' };

/* ---------- Líneas (ítems) de un pedido ---------- */
function pedidoLines(p) {
  if (p.lines) return p.lines;
  if (!p._lines) {
    const c = p.count || { total: 3 };
    const total = c.total || 3, priced = c.priced || 0, asked = c.asked || priced;
    p._lines = Array.from({ length: total }, (_, i) => ({
      desig: SYN[i % SYN.length] + ' · ítem ' + (i + 1),
      qty: String((i + 1) * 5), un: ['u', 'm', 'gl'][i % 3], ot: null,
      asked: i < asked ? { prov: ['Feyro', 'Electrocord', 'Sider'][i % 3], date: p.when.replace(/·.*/, '').trim() } : null,
      price: i < priced ? '$ ' + (1000 + i * 250).toLocaleString('es-AR') : null,
      consult: [],
    }));
  }
  return p._lines;
}
function lineStats(p) {
  const ls = pedidoLines(p);
  return { total: ls.length, priced: ls.filter(l => l.price).length, asked: ls.filter(l => l.asked).length };
}
/* deriva la etapa de un pedido a partir de sus ítems (auto-avance) */
function deriveStage(p) {
  if (p.stage === 'cancelado' || p.stage === 'solicitud') return p.stage;
  const s = lineStats(p);
  if (s.total && s.priced === s.total) return 'listo';
  if (s.asked > 0) return 'prov';
  return 'proceso';
}

/* ---------- Helpers de obra ---------- */
function activePedidos(o) { return o.pedidos.filter(p => p.stage !== 'cancelado'); }
function obraHasUrgent(o) { return o.pedidos.some(p => p.urgent); }
function obraTotals(o) {
  let total = 0, got = 0, asked = 0;
  activePedidos(o).forEach(p => { const s = lineStats(p); total += s.total; got += s.priced; asked += s.asked; });
  return { total, got, asked, pct: total ? Math.round(got / total * 100) : 0 };
}
function obraBadge(o) {
  if (o.state === 'archivada') return { cls: 'cerrada', text: 'cerrada' };
  const ps = activePedidos(o);
  const listos = ps.filter(p => p.stage === 'listo').length;
  if (ps.length && listos === ps.length) return { cls: 'listo', text: 'todo listo' };
  if (ps.some(p => p.stage === 'prov')) return { cls: 'prov', text: 'esperando prov.' };
  if (listos === 0 && ps.every(p => p.stage === 'solicitud')) return { cls: 'pedido', text: 'nuevo' };
  return { cls: 'proc', text: listos + ' / ' + ps.length + ' listos' };
}
function miniFlow(o) {
  return activePedidos(o).map(p =>
    p.stage === 'listo' ? '<span class="s f l"></span>' :
    (p.stage === 'proceso' || p.stage === 'prov') ? '<span class="s f"></span>' : '<span class="s"></span>'
  ).join('');
}

/* ---------- Lista de obras ---------- */
function obraCard(o) {
  const b = obraBadge(o), t = obraTotals(o);
  const sleep = o.state !== 'activa' ? ' sleep' : '';
  const on = o.id === SELECTED ? ' on' : '';
  let meta = '<span class="area">' + o.area + '</span>';
  if (o.state === 'archivada') meta += '<span class="dot"></span> ' + o.pedidos.length + ' pedidos <span class="dot"></span> ' + o.created;
  else if (o.state === 'durmiendo') meta += '<span class="dot"></span> ' + o.sleepInfo;
  else meta += '<span class="dot"></span> <span class="ic" data-ic="user"></span> ' + o.requester + ' <span class="dot"></span> ' + o.created;
  let extra = '';
  if (o.state === 'activa') {
    extra += '<div class="mini">' + miniFlow(o) + '</div>';
    if (obraHasUrgent(o)) { const u = o.pedidos.find(p => p.urgent); extra += '<div class="owarn"><span class="ic" data-ic="warning"></span> 1 pedido urgente · vence ' + u.urgent.due + '</div>'; }
    else extra += '<div class="ocount">' + activePedidos(o).length + ' pedidos · ' + t.got + '/' + t.total + ' ítems con precio</div>';
  } else if (o.state === 'archivada') extra += '<div class="mini">' + miniFlow(o) + '</div>';
  return '<div class="ob' + sleep + on + '" data-obra="' + o.id + '">' +
    '<div class="o1"><span class="onm">' + o.name + '</span><span class="obadge ' + b.cls + '">' + b.text + '</span></div>' +
    '<div class="o2">' + meta + '</div>' + extra + '</div>';
}
function passesFilters(o) {
  if (FILTERS.q && !o.name.toLowerCase().includes(FILTERS.q.toLowerCase())) return false;
  if (FILTERS.areas.size && !FILTERS.areas.has(o.area)) return false;
  if (FILTERS.urgent && !obraHasUrgent(o)) return false;
  return true;
}
function renderList() {
  const wantArchived = TAB === 'historial';
  const pool = OBRAS.filter(o => (wantArchived ? o.state === 'archivada' : o.state !== 'archivada')).filter(passesFilters);
  let html = '';
  if (!wantArchived) {
    const activas = pool.filter(o => o.state === 'activa'), durm = pool.filter(o => o.state === 'durmiendo');
    if (activas.length) html += '<div class="qsec">En curso <span class="n">· ' + activas.length + '</span></div>' + activas.map(obraCard).join('');
    if (durm.length) html += '<div class="qsec">Durmiendo <span class="n">· ' + durm.length + '</span></div>' + durm.map(obraCard).join('');
  } else html += '<div class="qsec">Archivadas <span class="n">· ' + pool.length + '</span></div>' + pool.map(obraCard).join('');
  if (!pool.length) html = '<div class="empty" style="padding:18px 6px">Sin obras para este filtro.</div>';
  const list = document.getElementById('qlist');
  list.innerHTML = html; hydrateIcons(list);
  list.querySelectorAll('.ob').forEach(el => el.addEventListener('click', () => { SELECTED = el.dataset.obra; OPEN = null; renderAll(); }));
}

/* ---------- Mini barra de ítems para la tarjeta del carril ---------- */
function miniSegs(p) {
  const ls = pedidoLines(p); let s = '';
  ls.forEach(l => { s += l.price ? '<span class="s got"></span>' : l.asked ? '<span class="s wait"></span>' : '<span class="s"></span>'; });
  return s;
}

/* ---------- Tarjeta de etapa actual (dentro del carril) ---------- */
function stageCard(o, p, idx) {
  const st = deriveStage(p), s = lineStats(p);
  const open = ' data-open="' + o.id + ':' + idx + '"';
  if (p.stage === 'cancelado')
    return '<div class="scard cancel"' + open + '><div class="s-top"><span class="ic" data-ic="x"></span> Cancelado acá</div>' +
      '<div class="s-meta">' + (p.reason || 'no avanza · queda en el registro') + '</div></div>';
  if (st === 'solicitud')
    return '<div class="scard solicitud"' + open + '><div class="s-top"><span class="ic" data-ic="envelope"></span> Llegó de ' + (p.by || 'O. Técnica') + '</div>' +
      (p.msg ? '<div class="s-msg">"' + p.msg + '"</div>' : '') +
      '<div class="s-meta">' + s.total + ' ítems · ' + p.when + '</div>' +
      '<div class="s-open"><span class="ic" data-ic="arrowRight"></span> abrir → pasa a proceso</div></div>';
  if (st === 'proceso')
    return '<div class="scard proceso"' + open + '><div class="s-top"><span class="ic" data-ic="clock"></span> Analizando</div>' +
      '<div class="iseg mini">' + miniSegs(p) + '</div><div class="s-meta">' + s.priced + '/' + s.total + ' con precio · sin pedir aún</div></div>';
  if (st === 'prov') {
    const falta = s.total - s.asked;
    return '<div class="scard prov"' + open + '><div class="s-top"><span class="ic" data-ic="truck"></span> Esperando precios</div>' +
      '<div class="iseg mini">' + miniSegs(p) + '</div><div class="s-meta">pedí ' + s.asked + '/' + s.total + (falta > 0 ? ' · faltan ' + falta + ' por pedir' : ' · esperando precios') + '</div>' +
      (p.urgent ? '<div class="s-flag"><span class="ic" data-ic="warning"></span> vence ' + p.urgent.due + '</div>' : '') + '</div>';
  }
  return '<div class="scard listo"' + open + '><div class="s-top"><span class="ic" data-ic="checkCircle"></span> Precio listo</div>' +
    '<div class="iseg mini">' + miniSegs(p) + '</div><div class="s-meta">' + s.priced + '/' + s.total + ' con precio · cotización lista</div></div>';
}

/* ---------- Una fila (carril) ---------- */
function laneRow(o, p, idx) {
  const cur = STAGES.findIndex(s => s.key === deriveStage(p));
  const cancelled = p.stage === 'cancelado';
  const curIdx = cancelled ? Math.max(1, STAGES.findIndex(s => s.key === 'proceso')) : cur; // cancelados se trababan en proceso (demo)
  let label = '<div class="swlabel' + (OPEN && OPEN.o === o.id && OPEN.idx === idx ? ' opened' : '') + '" data-open="' + o.id + ':' + idx + '">' +
    '<div class="l1"><span class="rev">Rev ' + p.rev + '</span><span class="tt">' + p.title + '</span></div>' +
    '<div class="mt">' + o.area + ' · ' + (p.by || '—') + ' · ' + p.when + '</div>' +
    (p.urgent ? '<div class="lurg"><span class="ic" data-ic="warning"></span> urgente · vence ' + p.urgent.due + '</div>' : '') + '</div>';
  let cells = '';
  for (let i = 0; i < STAGES.length; i++) {
    if (i === curIdx) cells += '<div class="swcell cur' + (cancelled ? ' halt' : '') + '">' + stageCard(o, p, idx) + '</div>';
    else if (i < curIdx) cells += '<div class="swcell done"><span class="node"><span class="ic" data-ic="check"></span></span></div>';
    else cells += '<div class="swcell future' + (cancelled ? ' dead' : '') + '"><span class="node"></span></div>';
  }
  return '<div class="swrow' + (cancelled ? ' cancel' : '') + '">' + label + cells + '</div>';
}

/* ---------- Board (globo + carriles) ---------- */
function renderBoard() {
  const o = OBRAS.find(x => x.id === SELECTED) || OBRAS[0];
  const t = obraTotals(o), wait = t.asked - t.got, archived = o.state === 'archivada';

  let head = archived ? '<div class="frozen"><span class="ic" data-ic="snow"></span><div class="t">Obra <b>archivada</b> — el tablero quedó congelado tal como se trabajó. No se edita; es el registro.</div><span class="st">CONGELADO</span></div>' : '';

  let tags = '<span class="gtag"><span class="area">' + o.area + '</span></span>' +
    '<span class="gtag"><span class="ic" data-ic="user"></span> pidió ' + o.requester + '</span>' +
    '<span class="gtag"><span class="ic" data-ic="calendar"></span> ' + (archived ? o.closedInfo : 'creada ' + o.created) + '</span>';
  if (o.client) tags += '<span class="gtag"><span class="ic" data-ic="buildings"></span> ' + o.client + '</span>';
  let actions = archived ? '' : '<div class="gact"><button class="btn primary sm"><span class="ic" data-ic="bell"></span> Pedir actualización</button><button class="btn sm"><span class="ic" data-ic="package"></span> Cerrar y archivar</button></div>';
  let note = (!archived && o.note) ? '<div class="gnote"><span class="ic" data-ic="warning"></span><div class="t"><b>Aviso al crear:</b> ' + o.note.text + '</div></div>' : '';
  const globe = '<div class="globe"><div class="g1"><div><h1>' + o.name + '</h1><div class="gtags">' + tags + '</div></div>' + actions + '</div>' + note +
    '<div class="gprog"><div class="lab"><span class="hd">Cotización de la obra</span>' + t.total + ' ítems en total · ' + activePedidos(o).length + ' pedidos</div>' +
    '<div><div class="bigbar"><div class="f got" style="width:' + (t.total ? t.got / t.total * 100 : 0) + '%"></div><div class="f wait" style="width:' + (t.total ? Math.max(0, wait) / t.total * 100 : 0) + '%"></div></div></div>' +
    '<div class="pctbox"><div class="pct">' + t.pct + '%</div><div class="pctsub">' + t.got + ' con precio · ' + Math.max(0, wait) + ' esperando · ' + (t.total - t.asked) + ' por pedir</div></div></div></div>';

  // carriles
  const order = ['solicitud', 'proceso', 'prov', 'listo', 'cancelado'];
  const peds = o.pedidos.slice().sort((a, b) => order.indexOf(deriveStage(a)) - order.indexOf(deriveStage(b)));
  const header = '<div class="swrow head"><div class="swhd corner">Pedido ↓ / Etapa →</div>' +
    STAGES.map(s => '<div class="swhd"><span class="st ' + s.key + '"></span> ' + s.label + '</div>').join('') + '</div>';
  const rows = peds.map((p) => laneRow(o, p, o.pedidos.indexOf(p))).join('');
  const board = '<div class="swim">' + header + rows + '</div>';

  const legend = '<div class="legend">' +
    '<div class="li"><span class="d got"></span> ítem con precio (listo)</div>' +
    '<div class="li"><span class="d wait"></span> pedido al proveedor (esperando)</div>' +
    '<div class="li"><span class="d todo"></span> por pedir</div>' +
    '<div class="li"><span class="ic" data-ic="check" style="width:14px;height:14px;color:var(--pos)"></span> etapa recorrida · <span style="border-bottom:2px dashed var(--line-2);width:18px;display:inline-block;margin:0 2px"></span> por recorrer</div>' +
    '<div class="li" style="color:var(--muted)">Cada acción avanza la etapa sola — el drag manual no hace falta.</div></div>';

  const scroll = document.getElementById('scroll');
  scroll.innerHTML = head + globe + board + legend;
  hydrateIcons(scroll);
  document.getElementById('crumbObra').textContent = o.name;
  scroll.querySelectorAll('[data-open]').forEach(el => el.addEventListener('click', () => {
    const [oid, i] = el.dataset.open.split(':'); openPedido(oid, +i);
  }));
}

/* ============================================================
   DRAWER — pedido abierto (checklist de ítems + consultar a técnica)
   ============================================================ */
function openPedido(oid, idx) {
  const o = OBRAS.find(x => x.id === oid); if (!o) return;
  const p = o.pedidos[idx]; if (!p) return;
  if (p.stage === 'solicitud') p.stage = 'proceso';   // abrir = pasa a proceso (ya la viste)
  OPEN = { o: oid, idx };
  renderBoard();
  renderDrawer();
}
function closeDrawer() { OPEN = null; document.getElementById('drawerHost').innerHTML = ''; renderBoard(); }

function priceCell(l) {
  if (l.price) return '<span class="dp ok"><span class="ic" data-ic="checkCircle"></span> ' + l.price + '</span>';
  if (l.asked) return '<span class="dp wait">esperando…</span>';
  return '<span class="dp none">— por pedir</span>';
}
function lineRow(l, i) {
  const tr = l.price ? ' listo' : (!l.asked ? ' topedir' : '');
  const ot = l.ot ? '<div class="dot-c"><span class="ic" data-ic="envelope"></span> OT: ' + l.ot + '</div>' : '';
  const cnt = l.consult.length;
  const consultBtn = '<button class="qbtn' + (cnt ? ' has' : '') + '" data-consult="' + i + '" title="Consultar a Oficina Técnica sobre este ítem">' +
    '<span class="ic" data-ic="' + (cnt ? 'envelope' : 'info') + '"></span>' + (cnt ? '<span class="qn">' + cnt + '</span>' : ' consultar') + '</button>';
  const ask = l.asked
    ? '<span class="ask on" data-ask="' + i + '"><span class="box"><span class="ic" data-ic="check"></span></span> Pedido</span><div class="askprov">' + l.asked.prov + ' · ' + l.asked.date + '</div>'
    : '<span class="ask" data-ask="' + i + '"><span class="box"></span> Marcar pedido</span>';
  let row = '<tr class="dline' + tr + '">' +
    '<td><div class="ddesig">' + l.desig + '</div>' + ot + '<div class="dactions">' + consultBtn + '</div></td>' +
    '<td class="dqty"><b>' + l.qty + '</b> ' + l.un + '</td>' +
    '<td class="daskcell">' + ask + '</td>' +
    '<td class="dprice">' + priceCell(l) + '</td></tr>';
  if (l._open) {
    const msgs = l.consult.map(m => '<div class="cmsg ' + m.by + '"><span class="cwho">' + (m.by === 'compras' ? 'Compras' : 'O. Técnica') + ' · ' + m.when + '</span>' + m.text + '</div>').join('') || '<div class="cempty">Sin consultas todavía sobre este ítem.</div>';
    row += '<tr class="cthread"><td colspan="4"><div class="cbox"><div class="chead"><span class="ic" data-ic="envelope"></span> Consulta puntual sobre <b>' + l.desig + '</b> <span class="cnote">— sólo este ítem, sin spam</span></div>' +
      '<div class="cmsgs">' + msgs + '</div>' +
      '<div class="cinput"><input placeholder="Escribir a Oficina Técnica… (ej: el proveedor ofrece otra marca, ¿sirve?)" data-cin="' + i + '" /><button class="btn sm primary" data-csend="' + i + '"><span class="ic" data-ic="arrowRight"></span> Enviar</button></div>' +
      '</div></td></tr>';
  }
  return row;
}
function renderDrawer() {
  if (!OPEN) return;
  const o = OBRAS.find(x => x.id === OPEN.o), p = o.pedidos[OPEN.idx];
  const ls = pedidoLines(p), s = lineStats(p), st = deriveStage(p), falta = s.total - s.asked;
  const stagePill = { proceso: ['proc', 'En proceso'], prov: ['prov', 'Esperando proveedor'], listo: ['listo', 'Precio listo'], cancelado: ['cancel', 'Cancelado'] }[st] || ['proc', 'En proceso'];

  const footFalta = falta > 0
    ? '<div class="falta"><span class="ic" data-ic="truck"></span> faltan ' + falta + ' ítem' + (falta > 1 ? 's' : '') + ' por pedir</div>'
    : '<div class="falta ok"><span class="ic" data-ic="checkCircle"></span> todo pedido · esperando precios</div>';

  const html =
    '<div class="drawer-back" data-close="1"></div>' +
    '<aside class="drawer">' +
      '<div class="dh">' +
        '<div class="dh1"><h2>' + p.title + '</h2><span class="rev">Rev ' + p.rev + '</span><span class="dpill ' + stagePill[0] + '"><span class="d"></span> ' + stagePill[1] + '</span>' +
          '<button class="dclose" data-close="1"><span class="ic" data-ic="x"></span></button></div>' +
        '<div class="dfrom"><span class="ic" data-ic="compute"></span> de Oficina Técnica · ' + (p.by || '—') + ' · ' + p.when + (p.urgent ? ' · <b class="urgtxt">urgente, vence ' + p.urgent.due + '</b>' : '') + '</div>' +
        (p.msg ? '<div class="dmsg"><span class="ic" data-ic="envelope"></span><span>"' + p.msg + '"</span></div>' : '') +
      '</div>' +
      '<div class="dscroll"><table class="ditab"><thead><tr><th>Ítem (designación)</th><th>Cant · Un</th><th>Pedí al proveedor</th><th class="r">Precio</th></tr></thead>' +
        '<tbody>' + ls.map((l, i) => lineRow(l, i)).join('') + '</tbody></table></div>' +
      '<div class="dfoot"><div class="prog"><div class="lab"><span>Avance de la cotización</span><b>pedí ' + s.asked + '/' + s.total + ' · con precio ' + s.priced + '/' + s.total + '</b></div>' +
        '<div class="bigbar"><div class="f got" style="width:' + (s.priced / s.total * 100) + '%"></div><div class="f wait" style="width:' + ((s.asked - s.priced) / s.total * 100) + '%"></div></div></div>' +
        footFalta + '<button class="btn primary sm"><span class="ic" data-ic="plus"></span> Cargar precio</button></div>' +
    '</aside>';

  const host = document.getElementById('drawerHost');
  host.innerHTML = html; hydrateIcons(host);
  host.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', closeDrawer));
  host.querySelectorAll('[data-ask]').forEach(el => el.addEventListener('click', () => {
    const l = ls[+el.dataset.ask];
    l.asked = l.asked ? null : { prov: 'Feyro', date: 'hoy' };
    renderDrawer(); renderBoard();
  }));
  host.querySelectorAll('[data-consult]').forEach(el => el.addEventListener('click', () => {
    const l = ls[+el.dataset.consult]; l._open = !l._open; renderDrawer();
  }));
  host.querySelectorAll('[data-csend]').forEach(el => el.addEventListener('click', () => {
    const i = +el.dataset.csend, inp = host.querySelector('[data-cin="' + i + '"]');
    if (inp && inp.value.trim()) { ls[i].consult.push({ by: 'compras', text: inp.value.trim(), when: 'hoy' }); renderDrawer(); }
  }));
  const firstOpenInput = host.querySelector('.cinput input'); if (firstOpenInput) firstOpenInput.focus();
}

function renderAll() { renderList(); renderBoard(); if (OPEN) renderDrawer(); else document.getElementById('drawerHost').innerHTML = ''; }

/* ---------- Tabs / filtros / búsqueda ---------- */
function bindControls() {
  document.querySelectorAll('.sx-tab').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.sx-tab').forEach(x => x.classList.toggle('on', x === b));
    TAB = b.dataset.tab;
    const wantArchived = TAB === 'historial';
    const first = OBRAS.find(o => (wantArchived ? o.state === 'archivada' : o.state !== 'archivada') && passesFilters(o));
    if (first) SELECTED = first.id; OPEN = null; renderAll();
  }));
  document.querySelectorAll('.fchip[data-area]').forEach(c => c.addEventListener('click', () => {
    const a = c.dataset.area; if (FILTERS.areas.has(a)) FILTERS.areas.delete(a); else FILTERS.areas.add(a);
    c.classList.toggle('on'); renderList();
  }));
  const urg = document.getElementById('fUrg');
  urg.addEventListener('click', () => { FILTERS.urgent = !FILTERS.urgent; urg.classList.toggle('on', FILTERS.urgent); renderList(); });
  const search = document.getElementById('search');
  search.addEventListener('input', () => { FILTERS.q = search.value; renderList(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && OPEN) closeDrawer(); });
}

/* ---------- Temas (3 oficiales: dark · grey · light) ---------- */
const THEMES = ['dark', 'grey', 'light'], THEME_IC = { dark: 'moon', grey: 'half', light: 'sun' }, THEME_KEY = 'iec.carriles.theme';
function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  const btn = document.getElementById('themeBtn'); if (btn) btn.innerHTML = icon(THEME_IC[t]);
  try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
}
function cycleTheme() { const cur = document.documentElement.getAttribute('data-theme') || 'dark'; applyTheme(THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length]); }

/* ---------- Init ---------- */
(function init() {
  let saved = 'dark'; try { saved = localStorage.getItem(THEME_KEY) || 'dark'; } catch (e) {}
  applyTheme(THEMES.includes(saved) ? saved : 'dark');
  document.getElementById('themeBtn').addEventListener('click', cycleTheme);
  bindControls(); renderAll();
})();
