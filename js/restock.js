// Sugerencias de compra: campanita en Surtidos y pantalla «Qué pedir».
// Solo LEE productos, ventas y ciclos. Lo único que guarda es su propia clave (KEY):
// días de entrega, zona, fechas especiales, pedidos en camino y días agotados.
const Restock = {
  KEY: 'cerveceria_restock_v1',
  DAYS: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
  DEFAULT_RULE: { days: [], lead: 1, every: 7 },
  qty: new Map(), budget: '', bound: false, timer: null,

  // ---------- Datos propios ----------
  state() {
    let saved = {};
    try { saved = JSON.parse(DataStore.getItem(this.KEY) || '{}') || {}; } catch { saved = {}; }
    const list = v => Array.isArray(v) ? v : [], object = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    return { rule: saved.rule ? object(saved.rule) : null, brands: object(saved.brands), service: Number(saved.service) || 1.65, events: list(saved.events), orders: list(saved.orders), soldOut: object(saved.soldOut), zone: String(saved.zone || ''), own: object(saved.own), dryNo: list(saved.dryNo) };
  },
  save(state) { Auth.requireAdmin(); DataStore.setItem(this.KEY, JSON.stringify(state)); },
  brandKey(value) { return String(value || '').trim().toLowerCase(); },

  // ---------- Cálculo ----------
  entries() { return Database.getInventoryCycles().flatMap(c => Array.isArray(c.entries) ? c.entries : []); },

  // Lo pedido que todavía no aparece como surtido. Un pedido atrasado ya no se descuenta: se pregunta por él.
  pendingOrders(state, entries, now) {
    const F = RestockForecast, used = new Map();
    return [...state.orders].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).map(order => {
      const items = (order.items || []).map(item => {
        let left = Number(item.units) || 0;
        entries.forEach((e, i) => {
          if (left <= 0 || String(e.productId) !== String(item.productId) || !(new Date(e.occurredAt) > new Date(order.createdAt))) return;
          const free = (Number(e.units) || 0) - (used.get(i) || 0), take = Math.min(left, Math.max(0, free));
          used.set(i, (used.get(i) || 0) + take); left -= take;
        });
        return { ...item, left, late: F.dayDiff(now, item.arrives) > 1 };
      }).filter(item => item.left > 0);
      return { ...order, items };
    }).filter(order => order.items.length);
  },

  analyze(now = new Date()) {
    const F = RestockForecast, state = this.state(), rule = state.rule || this.DEFAULT_RULE;
    const lines = F.linesByProduct(Database.getSales()), entries = this.entries();
    const orders = this.pendingOrders(state, entries, now);
    const products = Database.getProducts().filter(p => p.activo !== false);
    const daily = new Map(products.map(p => [String(p.id), F.series({ lines: lines.get(String(p.id)) || [], now })]));
    // Días sin venta posible: ley seca o cierre que anotó el dueño, y días en que la tienda entera no vendió.
    const past = F.closedDays([...daily.values()]), noSale = new Set(), closed = new Set(past.closed);
    state.events.filter(e => e.closed).forEach(e => { for (let d = F.parse(e.from); F.dateKey(d) <= e.to; d = F.addDays(d, 1)) { noSale.add(F.dateKey(d)); closed.add(F.dateKey(d)); } });
    const events = [...RestockCalendar.between(F.addDays(now, -1200), F.addDays(now, 120), state.zone), ...state.events.filter(e => !e.closed).map(e => ({ ...e, percent: Number(e.percent) || 0, owner: true }))];
    const learned = F.learn({ total: past.total, closed, events, now }), effects = RestockCalendar.effects(events, learned, state.own);
    const span = F.schedule(rule, now).horizon, special = k => { const x = effects.get(k); return !!x && !x.event.quiet; };
    const season = F.season({ total: past.total, closed, skip: special, now, horizon: span });
    // En una fecha especial manda lo aprendido de esa fecha; en días comunes, la temporada.
    const boost = date => { const k = F.dateKey(date); return noSale.has(k) ? 0 : (effects.get(k)?.mult ?? 1) * (special(k) ? 1 : season.mult); };
    const doubt = date => { const x = effects.get(F.dateKey(date)); return x ? x.doubt / Math.max(0.2, x.mult) : 0; };
    const rows = products.map(product => {
      const id = String(product.id), sold = lines.get(id) || [], own = entries.filter(e => String(e.productId) === id);
      const stock = Math.max(0, Number(product.stock) || 0), size = Number(product.unidadesPorCarton);
      const box = Number.isInteger(size) && size > 1 ? size : 1;
      const soldOut = F.inferSoldOut({ stock, lines: sold, entries: own, now });
      (state.soldOut[id] || []).forEach(k => soldOut.add(k));
      const plan = F.schedule(state.brands[this.brandKey(product.marca)] || rule, now);
      const f = F.demand({ data: daily.get(id), now, soldOut, effect: k => effects.get(k)?.mult ?? 1, closed: k => closed.has(k) || RestockCalendar.isParty(effects.get(k)), horizon: plan.horizon });
      const coming = orders.flatMap(o => o.items).filter(i => String(i.productId) === id && !i.late);
      const pending = coming.reduce((s, i) => s + i.left, 0);
      const minimum = Math.max(0, Number(product.stockMinimo ?? 5) || 0);
      const s = F.suggest({ f, stock, pending, box, minimum, plan, service: state.service, boost, doubt, now });
      const unit = Number(product.costoPieza ?? product.precioCompra) || 0, carton = Number(product.costoCarton) || 0;
      const boxCost = box > 1 && carton > 0 ? carton : unit > 0 ? unit * box : null;
      const price = box > 1 && Number(product.precioCarton) > 0 ? Number(product.precioCarton) : (Number(product.precioVenta ?? product.precio) || 0) * box;
      const last = sold.reduce((m, l) => !m || l.date > m ? l.date : m, null);
      const fresh = own.some(e => F.dayDiff(now, e.occurredAt) < 30);
      return {
        id, product, name: [product.nombre, product.presentacion].filter(Boolean).join(' '), stock, box, pending, minimum, f, plan, boxCost, ...s,
        lastYear: F.lastYear({ data: daily.get(id), now, horizon: plan.horizon }),
        nextComing: coming.map(i => i.arrives).sort()[0] || null,
        dailyGain: f.enough && boxCost !== null ? Math.max(0, price - boxCost) * f.base / box : 0,
        idle: stock > 0 && last !== null && F.dayDiff(now, last) >= 30 && !fresh
      };
    });
    rows.forEach(r => { if (r.idle) { r.status = 'sin-movimiento'; r.boxes = r.pieces = 0; } });
    const order = { 'pide-hoy': 0, 'sin-datos': 1, proximo: 2, bien: 3, 'sin-movimiento': 4 };
    const place = r => r.status === 'sin-datos' && !r.boxes ? 3 : order[r.status];
    rows.sort((a, b) => place(a) - place(b) || (a.days ?? 999) - (b.days ?? 999) || a.name.localeCompare(b.name));
    return { rows, orders, state, configured: !!state.rule, now, events, learned, effects, noSale, season };
  },

  // Anota que hoy hubo un producto en cero. Se llama fuera del cobro y como mucho una vez al día por producto.
  markSoldOut(now = new Date()) {
    const today = RestockForecast.dateKey(now), limit = RestockForecast.dateKey(RestockForecast.addDays(now, -90));
    const state = this.state();
    let changed = false;
    Database.getProducts().forEach(p => {
      if (p.activo === false || Number(p.stock) > 0) return;
      const id = String(p.id), days = (state.soldOut[id] || []).filter(k => k >= limit);
      if (days.includes(today)) return;
      state.soldOut[id] = [...days, today]; changed = true;
    });
    if (changed) DataStore.setItem(this.KEY, JSON.stringify(state));
  },

  // ---------- Textos ----------
  esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); },
  boxes(n, box) { return box > 1 ? n + (n === 1 ? ' cartón' : ' cartones') : n + (n === 1 ? ' pieza' : ' piezas'); },
  amount(units, box) {
    if (box <= 1) return this.boxes(Math.round(units), 1);
    const full = Math.floor(units / box), loose = Math.round(units - full * box);
    if (!full) return this.boxes(loose, 1);
    return this.boxes(full, box) + (loose ? ' + ' + this.boxes(loose, 1) : '');
  },
  about(units, box) { const n = units / box, r = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10; return this.boxes(r, box); },
  money(n) { return '$' + n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
  day(value, now = new Date()) {
    const F = RestockForecast, n = F.dayDiff(value, now), d = F.startOf(value);
    if (n === 0) return 'hoy';
    if (n === 1) return 'mañana';
    return 'el ' + this.DAYS[d.getDay()] + (n > 6 || n < 0 ? ' ' + d.getDate() + ' de ' + d.toLocaleDateString('es-MX', { month: 'long' }) : '');
  },
  runsOut(r, now) {
    if (r.stock <= 0) return 'Ya no te queda';
    if (r.status === 'sin-datos') return 'Todavía no tengo suficientes ventas para calcularlo';
    if (r.status === 'sin-movimiento') return 'No se ha vendido en 30 días';
    return r.runsOutOn ? 'Se te acaba ' + this.day(r.runsOutOn, now) : 'Te alcanza para más de 90 días';
  },
  percent(p) { return p >= 0.95 ? 'más de 95 %' : Math.round(p * 100) + ' %'; },
  riskText(r, now) {
    if (!r.f.enough || r.stock <= 0 || r.status === 'sin-movimiento') return '';
    if (r.risk >= 0.2) return 'Probabilidad de que se acabe antes de que llegue un pedido hecho hoy: ' + this.percent(r.risk) + '.';
    if (r.boxes && r.riskNext >= 0.05) return 'Si no pides, probabilidad de que se acabe antes de tu siguiente compra: ' + this.percent(r.riskNext) + '.';
    return '';
  },
  range(from, to) { const f = k => { const d = RestockForecast.parse(k); return d.getDate() + ' de ' + d.toLocaleDateString('es-MX', { month: 'long' }); }; return from === to ? f(from) : 'del ' + f(from) + ' al ' + f(to); },
  // Una sola línea: qué pasó el año pasado y cómo va el negocio.
  yearText(r) {
    const y = r.lastYear; if (!y || !(y.sold > 0)) return '';
    const g = y.growth === null ? null : Math.round(y.growth * 100);
    return 'El año pasado, en estos ' + r.plan.horizon + ' días: ' + this.about(y.sold, r.box) + '.' + (g === null || Math.abs(g) < 3 ? '' : ' Hoy vendes ' + Math.abs(g) + ' % ' + (g > 0 ? 'más' : 'menos') + '.');
  },
  // Fechas especiales que caen dentro de los días que cubre el pedido.
  within(r, data) {
    const F = RestockForecast, names = new Map(); let dry = 0;
    for (let i = 0; i < r.plan.horizon; i++) {
      const k = F.dateKey(F.addDays(data.now, i)), x = data.effects.get(k);
      if (data.noSale.has(k)) dry++;
      else if (x && Math.abs(x.mult - 1) >= 0.03) names.set(x.event.name, (x.mult >= 1 ? '+' : '−') + Math.round(Math.abs(x.mult - 1) * 100) + ' %');
    }
    const list = [...names].map(([n, p]) => n + ' (' + p + ')');
    if (data.season.years && Math.abs(data.season.mult - 1) >= 0.03) list.push('temporada, según años anteriores (' + (data.season.mult > 1 ? '+' : '−') + Math.round(Math.abs(data.season.mult - 1) * 100) + ' %)');
    return (list.length ? ' Tomé en cuenta: ' + list.join(', ') + '.' : '') + (dry ? ' No conté ' + dry + (dry === 1 ? ' día' : ' días') + ' sin venta.' : '');
  },
  explain(r, data) {
    const now = data.now;
    const arrives = 'Un pedido hecho hoy llega ' + this.day(r.plan.arrives, now) + ' y el siguiente ' + this.day(r.plan.next, now) + '.';
    const have = 'Tienes ' + this.amount(r.stock, r.box) + (r.pending ? ' y vienen en camino ' + this.amount(r.pending, r.box) : '') + '.';
    if (r.status === 'sin-movimiento') return have + ' No se ha vendido en 30 días: no pidas más por ahora.';
    if (!r.f.enough) return 'Todavía no tengo suficientes ventas de este producto (necesito al menos 14 días y 5 tickets). Mientras tanto uso el stock mínimo que pusiste: ' + this.amount(r.minimum, r.box) + '. ' + have;
    const week = [1, 2, 3, 4].reduce((s, d) => s + r.f.factor[d], 0) / 4 * r.f.base;
    const best = r.f.factor.indexOf(Math.max(...r.f.factor));
    const sells = 'Vendes ' + (r.box > 1 ? 'unos ' : 'unas ') + this.about(week, r.box) + ' al día de lunes a jueves' + (r.f.factor[best] * r.f.base > week * 1.15 ? ' y ' + this.about(r.f.factor[best] * r.f.base, r.box) + ' los ' + this.DAYS[best] + (/[oó]$/.test(this.DAYS[best]) || best === 6 || best === 0 ? 's' : '') : '') + '.';
    return sells + ' ' + have + ' ' + arrives + ' Hasta entonces calculo vender ' + this.about(r.need, r.box) + ', más ' + this.about(r.reserve, r.box) + ' de reserva.' + this.within(r, data) + ' ' + (r.boxes ? 'Por eso sugiero ' + this.boxes(r.boxes, r.box) + '.' : 'Por eso no hace falta pedir.') + (r.f.error !== null ? ' Al probar este cálculo con tus ventas pasadas, se equivocó en promedio ' + Math.round(r.f.error * 100) + ' %.' : ' Todavía hay pocas ventas para medir qué tanto acierta.');
  },

  alerts(data = this.analyze()) {
    const now = data.now, list = [];
    data.rows.forEach(r => {
      const left = r.stock > 0 ? 'Te quedan ' + this.amount(r.stock, r.box) + '. ' : '';
      if (r.boxes && (r.status === 'pide-hoy' || r.status === 'sin-datos')) list.push({ level: 0, days: r.days ?? 0, title: 'Pide hoy: ' + r.name + ', ' + this.boxes(r.boxes, r.box), text: r.status === 'sin-datos' ? left + 'Llegó al mínimo que pusiste.' : left + this.runsOut(r, now) + '. Un pedido hecho hoy llega ' + this.day(r.plan.arrives, now) + '.' });
      else if (r.status === 'proximo') list.push({ level: 2, days: r.days, title: 'En tu próximo pedido: ' + r.name + ', ' + this.boxes(r.boxes, r.box), text: this.runsOut(r, now) + '.' });
      else if (r.nextComing && r.runsOutOn && r.f.enough && r.runsOutOn < RestockForecast.startOf(r.nextComing)) list.push({ level: 1, days: r.days, title: r.name + ' se acaba antes de que llegue tu pedido', text: this.runsOut(r, now) + '; el pedido llega ' + this.day(r.nextComing, now) + '.' });
      if (r.f.rising) list.push({ level: 3, days: r.days, title: r.name + ' se está vendiendo ' + Math.round(r.f.trend * 100) + ' % más', text: 'Comparo los últimos 7 días con las 3 semanas anteriores. La sugerencia ya lo toma en cuenta.' });
      r.f.unusual.filter(u => RestockForecast.dayDiff(now, u.date) <= 7).forEach(u => list.push({ level: 3, days: 50, title: 'Venta fuera de lo común: ' + this.amount(u.qty, r.box) + ' de ' + r.name, text: 'Fue ' + this.day(u.date, now) + ', en un solo ticket. No la tomé como venta normal. ¿Se va a repetir?' }));
      if (r.status === 'sin-movimiento') list.push({ level: 4, days: 99, title: 'No pidas más: ' + r.name, text: 'Tienes ' + this.amount(r.stock, r.box) + ' y no se ha vendido en 30 días.' });
    });
    data.orders.forEach(o => { if (o.items.some(i => i.late)) list.push({ level: 1, days: 0, title: '¿Ya llegó tu pedido?', text: o.items.filter(i => i.late).map(i => i.name).join(', ') + '. Regístralo en Surtidos o ciérralo en «Qué pedir».' }); });
    return list.sort((a, b) => a.level - b.level || a.days - b.days);
  },

  // ---------- Campanita en Surtidos ----------
  start() {
    if (this.bound) return;
    this.bound = true;
    // Se espera a que termine el cobro: el cálculo nunca corre dentro de la venta.
    window.addEventListener('inventory:updated', () => this.refreshSoon());
  },
  refreshSoon() { clearTimeout(this.timer); this.timer = setTimeout(() => this.refresh(), 600); },
  refresh() {
    try {
      if (!CashSession.getActiveSession()) return;
      try { this.markSoldOut(); } catch (e) { console.warn('[Resurtido] No se anotó el día agotado:', e); }
      const bell = document.getElementById('restock-bell');
      // Solo se calcula si la campanita está a la vista.
      if (!bell || !Auth.isAdmin()) return;
      const n = this.analyze().rows.filter(r => r.boxes && (r.status === 'pide-hoy' || r.status === 'sin-datos')).length;
      const badge = bell.querySelector('.restock-badge');
      badge.hidden = !n; badge.textContent = n;
      bell.setAttribute('aria-label', 'Sugerencias de compra' + (n ? ': ' + n + (n === 1 ? ' producto' : ' productos') + ' por pedir hoy' : ''));
    } catch (error) { console.error('[Resurtido] No se pudieron calcular las sugerencias:', error); }
  },

  // ---------- Pantalla «Qué pedir» ----------
  count(r) { return this.qty.has(r.id) ? this.qty.get(r.id) : r.boxes; },
  chosen(data) { return data.rows.map(r => ({ r, n: this.count(r) })).filter(x => x.n > 0); },

  render(host = document.getElementById('restock-content')) {
    Auth.requireAdmin();
    const data = this.analyze(), chosen = this.chosen(data), now = data.now;
    const top = data.rows.filter(r => r.boxes > 0 || this.count(r) > 0), rest = data.rows.filter(r => !top.includes(r));
    const total = chosen.reduce((s, x) => s + (x.r.boxCost || 0) * x.n, 0), missing = chosen.filter(x => x.r.boxCost === null);
    const budget = Number(this.budget) || 0;
    host.innerHTML = '<div class="restock-head"><button type="button" class="btn secondary" data-rs="back">← Surtidos</button><div><h2>Qué pedir</h2><p>Son sugerencias: tú decides. Aquí no se cambia tu inventario ni tus ventas.</p></div></div>'
      + (data.configured ? '' : '<p class="restock-note">⚠️ Aún no me dices qué días compras mercancía. Por ahora supongo que compras cada 7 días y que la tienes al día siguiente. Ponlo abajo, en «Días de compra».</p>')
      + this.noticesHtml(data) + this.ordersHtml(data)
      + '<div class="restock-list">' + (top.length ? top.map(r => this.rowHtml(r, data)).join('') : '<p class="restock-empty">✅ No hace falta pedir nada hoy.</p>') + '</div>'
      + '<section class="restock-total"><div><span>Total del pedido</span><strong>' + this.money(total) + '</strong></div>'
      + (missing.length ? '<p class="restock-note">Falta el costo de: ' + this.esc(missing.map(x => x.r.name).join(', ')) + '. No está sumado.</p>' : '')
      + (budget && total > budget ? '<p class="restock-note">Te faltan ' + this.money(total - budget) + ' para todo el pedido.</p>' : '')
      + '<div class="restock-budget"><label for="rs-budget">¿Cuánto puedes invertir?</label><input id="rs-budget" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Opcional" value="' + this.esc(this.budget) + '"><button type="button" class="btn secondary" data-rs="fit">Ajustar al dinero</button></div>'
      + '<div class="restock-actions"><button type="button" class="btn" data-rs="copy" ' + (chosen.length ? '' : 'disabled') + '>Copiar lista</button><button type="button" class="btn secondary" data-rs="ordered" ' + (chosen.length ? '' : 'disabled') + '>Ya lo pedí</button>' + (this.qty.size ? '<button type="button" class="restock-link" data-rs="reset">Volver a lo sugerido</button>' : '') + '</div><p id="rs-message" role="status"></p></section>'
      + (rest.length ? '<details class="restock-box"><summary>Productos que no necesitas pedir (' + rest.length + ')</summary><div class="restock-list">' + rest.map(r => this.rowHtml(r, data)).join('') + '</div></details>' : '')
      + this.settingsHtml(data);
    this.bind(host);
  },

  rowHtml(r, data) {
    const now = data.now, risk = this.riskText(r, now), n = this.count(r), tag = { 'pide-hoy': 'Pide hoy', proximo: 'Próximo pedido', 'sin-movimiento': 'No pidas más' }[r.status] || (r.status === 'sin-datos' ? (r.boxes ? 'Llegó al mínimo' : 'Pocas ventas') : '');
    return '<article class="restock-row status-' + r.status + '" data-id="' + this.esc(r.id) + '"><div class="restock-info"><h3>' + this.esc(r.name) + (tag ? ' <span class="restock-tag">' + tag + '</span>' : '') + '</h3><p>Quedan ' + this.esc(this.amount(r.stock, r.box)) + (r.pending ? ' · En camino ' + this.esc(this.amount(r.pending, r.box)) : '') + '</p><p class="restock-when">' + this.esc(this.runsOut(r, now)) + '</p>' + (risk ? '<p>' + this.esc(risk) + '</p>' : '') + (this.yearText(r) ? '<p>' + this.esc(this.yearText(r)) + '</p>' : '') + '</div>'
      + '<div class="restock-qty"><button type="button" data-rs="less" aria-label="Quitar uno">−</button><input type="number" min="0" step="1" inputmode="numeric" value="' + n + '" aria-label="Cantidad de ' + this.esc(r.name) + '"><button type="button" data-rs="more" aria-label="Agregar uno">+</button><small>' + (r.box > 1 ? 'cartones de ' + r.box : 'piezas') + '</small></div>'
      + '<div class="restock-cost">' + (r.boxCost === null ? 'Sin costo' : this.money(r.boxCost * n)) + '</div>'
      + '<details><summary>¿Por qué?</summary><p>' + this.esc(this.explain(r, data)) + '</p></details></article>';
  },
  // Ley seca publicada para la zona elegida que el dueño todavía no contesta.
  dryPending(data) {
    const today = RestockForecast.dateKey(data.now), { state } = data;
    return RestockCalendar.DRY.filter(d => d.zone === state.zone && d.to >= today && !state.dryNo.includes(d.id) && !state.events.some(e => e.source === d.id));
  },
  noticesHtml(data) {
    const F = RestockForecast, { state, now } = data;
    const dry = this.dryPending(data).map(d => '<div class="restock-note restock-ask"><p><strong>Ley seca publicada: ' + this.esc(d.zone + ', ' + this.range(d.from, d.to)) + '.</strong> ¿Aplica en tu calle? Si dices que sí, no cuento venta esos días.</p><span><button type="button" class="btn secondary" data-rs="dry-yes" data-key="' + d.id + '">Sí aplica</button><button type="button" class="restock-link" data-rs="dry-no" data-key="' + d.id + '">No</button></span></div>').join('');
    const saint = state.zone && data.events.find(e => e.patronal && F.dayDiff(F.parse(e.from), now) >= 0 && F.dayDiff(F.parse(e.from), now) <= 45);
    const known = saint && (RestockCalendar.DRY.some(d => d.zone === state.zone && Math.abs(F.dayDiff(F.parse(d.from), F.parse(saint.from))) <= 20) || state.events.some(e => e.closed && Math.abs(F.dayDiff(F.parse(e.from), F.parse(saint.from))) <= 20));
    const ask = saint && !known ? '<p class="restock-note">Se acerca la fiesta de tu zona (' + this.esc(this.range(saint.from, saint.to)) + '). En Xochimilco suele haber ley seca esos días: confírmalo y, si aplica, anótalo abajo en «Fiestas y ley seca».</p>' : '';
    const list = this.alerts(data).filter(a => a.level === 1 || a.level === 3);
    return dry + ask + (list.length ? '<details class="restock-box restock-notices"><summary>Avisos (' + list.length + ')</summary><ul>' + list.map(a => '<li class="level-' + a.level + '"><strong>' + this.esc(a.title) + '</strong><span>' + this.esc(a.text) + '</span></li>').join('') + '</ul></details>' : '');
  },
  ordersHtml(data) {
    if (!data.orders.length) return '';
    return '<section class="restock-box"><h3>Pedidos en camino</h3>' + data.orders.map(o => '<div class="restock-order" data-order="' + this.esc(o.id) + '"><p>' + o.items.map(i => this.esc(i.name + ': ' + this.amount(i.left, Number(i.box) || 1)) + ' · ' + (i.late ? '<strong>debió llegar ' : 'llega ') + this.esc(this.day(i.arrives, data.now)) + (i.late ? '</strong>' : '')).join('<br>') + '</p><button type="button" class="btn secondary" data-rs="close-order">Cerrar pedido</button></div>').join('') + '<p class="restock-hint">Cuando llegue, regístralo en Surtidos y se descuenta solo de aquí. «Cerrar pedido» solo quita el recordatorio; no cambia existencias.</p></section>';
  },
  daysHtml(prefix, days) { return '<div class="restock-days">' + [1, 2, 3, 4, 5, 6, 0].map(d => '<label><input type="checkbox" name="' + prefix + '" value="' + d + '"' + (days.includes(d) ? ' checked' : '') + '>' + this.DAYS[d].slice(0, 3) + '</label>').join('') + '</div>'; },
  settingsHtml(data) {
    const { state } = data, rule = { ...this.DEFAULT_RULE, ...(state.rule || {}) };
    const brands = [...new Set(data.rows.map(r => String(r.product.marca || '').trim()).filter(Boolean))].sort();
    const names = r => (r.days.length ? r.days.map(d => this.DAYS[d]).join(', ') : 'cada ' + r.every + ' días') + '; tarda ' + r.lead + (r.lead === 1 ? ' día' : ' días');
    return '<details class="restock-box" ' + (data.configured ? '' : 'open') + '><summary>Días de compra</summary><form id="rs-rule"><label>¿Qué días recibes o traes mercancía? (vacío si no es fijo)</label>' + this.daysHtml('day', rule.days)
      + '<label>¿Cuántos días pasan entre que la pides y la tienes? (0 si es el mismo día)<input name="lead" type="number" min="0" max="60" step="1" required value="' + rule.lead + '"></label><label>Si no hay día fijo, ¿cada cuántos días compras?<input name="every" type="number" min="1" max="90" step="1" required value="' + rule.every + '"></label>'
      + (brands.length ? '<label>Aplicar a<select name="brand"><option value="">Todas las marcas</option>' + brands.map(b => '<option>' + this.esc(b) + '</option>').join('') + '</select></label>' : '')
      + '<label>Reserva de seguridad<select name="service">' + [[1.28, 'Menor (menos dinero guardado)'], [1.65, 'Normal'], [2.05, 'Mayor (menos riesgo de quedarte sin producto)']].map(([v, t]) => '<option value="' + v + '"' + (v === state.service ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label><button class="btn" type="submit">Guardar</button></form>'
      + Object.entries(state.brands).map(([k, r]) => '<p class="restock-line">' + this.esc((r.name || k) + ': ' + names(r)) + ' <button type="button" class="restock-link" data-rs="drop-brand" data-key="' + this.esc(k) + '">Quitar</button></p>').join('') + '</details>'
      + this.datesHtml(data);
  },
  datesHtml(data) {
    const F = RestockForecast, { state, now } = data, today = F.dateKey(now), limit = F.dateKey(F.addDays(now, 60));
    const next = data.events.filter(e => !e.quiet && !e.owner && e.to >= today && e.from <= limit);
    const auto = e => { const info = data.learned.get(e.id); return { value: Math.round((info.mult - 1) * 100), text: info.times ? 'aprendido de tus ventas' : 'estimado' }; };
    return '<details class="restock-box" id="rs-dates"><summary>Fiestas y ley seca</summary>'
      + '<form id="rs-zone"><label>¿En qué barrio o pueblo está la tienda?<select name="zone"><option value="">Elige uno</option>' + RestockCalendar.ZONES.map(z => '<option' + (z === state.zone ? ' selected' : '') + '>' + this.esc(z) + '</option>').join('') + '</select></label></form>'
      + '<p class="restock-hint">Sirve para contar su fiesta y avisarte de la ley seca que ya se publicó.</p>'
      + '<h3>Próximos 60 días</h3>' + (next.length ? next.map(e => { const a = auto(e); return '<div class="restock-date"><div><strong>' + this.esc(e.name) + '</strong><span>' + this.esc(this.range(e.from, e.to)) + (e.approximate ? ' (fecha aproximada)' : '') + '</span></div><label>Venta extra %<input type="number" min="-100" max="1000" step="1" data-own="' + this.esc(e.id) + '" value="' + this.esc(state.own[e.id] ?? '') + '" placeholder="' + a.value + '"></label><small>' + (state.own[e.id] !== undefined ? 'lo pusiste tú' : a.text) + '</small></div>'; }).join('') : '<p class="restock-hint">No hay fechas especiales.</p>')
      + '<p class="restock-hint">Los estimados son un punto de partida. Se corrigen solos con lo que vendas en cada fecha. Si tú sabes el dato, escríbelo.</p>'
      + '<h3>Agregar otra fecha</h3><form id="rs-event"><label>¿Qué pasa ese día?<select name="type"><option value="more">Voy a vender más</option><option value="closed">No podré vender (ley seca o cierre)</option></select></label><label>Nombre<input name="name" maxlength="60" required placeholder="Fiesta de la colonia"></label><label>Desde<input name="from" type="date" required></label><label>Hasta<input name="to" type="date" required></label><label data-percent>¿Cuánto más vendes esos días? (%)<input name="percent" type="number" min="1" max="1000" step="1" required placeholder="50"></label><button class="btn" type="submit">Agregar</button></form>'
      + state.events.map(e => '<p class="restock-line">' + this.esc(e.name + ' · ' + this.range(e.from, e.to) + ' · ' + (e.closed ? 'sin venta' : '+' + e.percent + ' %')) + ' <button type="button" class="restock-link" data-rs="drop-event" data-key="' + this.esc(e.id) + '">Quitar</button></p>').join('') + '</details>';
  },

  bind(host) {
    const again = () => { const y = host.parentElement?.scrollTop || 0, label = d => d.closest('[data-id]')?.dataset.id || d.querySelector('summary').textContent.replace(/\d+/g, ''), open = new Map([...host.querySelectorAll('details')].map(d => [label(d), d.open])); this.render(host); host.querySelectorAll('details').forEach(d => { if (open.has(label(d))) d.open = open.get(label(d)); }); if (host.parentElement) host.parentElement.scrollTop = y; };
    const say = text => { const m = host.querySelector('#rs-message'); if (m) m.textContent = text; };
    const set = (id, n) => { this.qty.set(id, Math.max(0, Math.min(99999, Math.floor(Number(n) || 0)))); again(); };
    const change = fn => { const state = this.state(); fn(state); this.save(state); again(); };
    host.onclick = async e => {
      const button = e.target.closest('[data-rs]'); if (!button) return;
      const action = button.dataset.rs, id = button.closest('[data-id]')?.dataset.id;
      try {
        if (action === 'back') return App.showView('surtidos');
        if (action === 'less' || action === 'more') return set(id, Number(button.parentElement.querySelector('input').value) + (action === 'more' ? 1 : -1));
        if (action === 'reset') { this.qty.clear(); return again(); }
        if (action === 'fit') {
          if (!(Number(this.budget) > 0)) return say('Escribe cuánto puedes invertir.');
          const rows = this.chosen(this.analyze()).map(({ r, n }) => ({ id: r.id, boxes: n, boxCost: r.boxCost, dailyGain: r.dailyGain, urgent: r.status === 'pide-hoy' }));
          const fit = RestockForecast.fitBudget(rows, this.budget); fit.boxes.forEach((n, key) => this.qty.set(key, n)); again();
          return say('Ajustado: primero lo urgente y lo que más ganancia protege. Sobran ' + this.money(fit.left) + '.');
        }
        if (action === 'copy') return await this.copy(say);
        if (action === 'ordered') return this.placeOrder(again, say);
        if (action === 'close-order') { if (confirm('¿Cerrar este pedido? Deja de contarse como mercancía en camino. No cambia tus existencias.')) { const key = button.closest('[data-order]').dataset.order; change(s => { s.orders = s.orders.filter(o => o.id !== key); }); } return; }
        if (action === 'dry-yes') { const d = RestockCalendar.DRY.find(x => x.id === button.dataset.key); return change(s => { s.events.push({ id: crypto.randomUUID(), source: d.id, closed: true, name: 'Ley seca, ' + d.zone, from: d.from, to: d.to }); }); }
        if (action === 'dry-no') return change(s => { s.dryNo.push(button.dataset.key); });
        if (action === 'drop-brand') return change(s => { delete s.brands[button.dataset.key]; });
        if (action === 'drop-event') return change(s => { s.events = s.events.filter(x => x.id !== button.dataset.key); });
      } catch (error) { say(error.message); }
    };
    host.onchange = e => {
      if (e.target.id === 'rs-budget') { this.budget = e.target.value; return; }
      if (e.target.name === 'type') { const label = host.querySelector('[data-percent]'), off = e.target.value === 'closed'; label.hidden = off; label.querySelector('input').disabled = off; return; }
      try {
        if (e.target.name === 'zone') return change(s => { s.zone = e.target.value; });
        if (e.target.dataset.own) { const value = e.target.value.trim(), n = Math.max(-100, Math.min(1000, Number(value))); return change(s => { if (value === '' || !Number.isFinite(n)) delete s.own[e.target.dataset.own]; else s.own[e.target.dataset.own] = n; }); }
      } catch (error) { return say(error.message); }
      const row = e.target.closest('.restock-qty'); if (row) set(row.closest('[data-id]').dataset.id, e.target.value);
    };
    host.querySelector('#rs-rule').onsubmit = e => {
      e.preventDefault(); const f = e.target, brand = f.brand?.value || '';
      const rule = { days: [...f.querySelectorAll('[name=day]:checked')].map(x => Number(x.value)), lead: Number(f.lead.value), every: Number(f.every.value) };
      try { change(s => { s.service = Number(f.service.value); if (brand) s.brands[this.brandKey(brand)] = { ...rule, name: brand }; else s.rule = rule; }); say('Guardado.'); } catch (error) { say(error.message); }
    };
    host.querySelector('#rs-event').onsubmit = e => {
      e.preventDefault(); const f = e.target.elements;
      if (f.to.value < f.from.value) return say('La fecha final debe ser igual o posterior a la inicial.');
      const event = { id: crypto.randomUUID(), name: f.name.value.trim(), from: f.from.value, to: f.to.value, ...(f.type.value === 'closed' ? { closed: true } : { percent: Number(f.percent.value) }) };
      try { change(s => { s.events.push(event); }); say('Fecha agregada.'); } catch (error) { say(error.message); }
    };
  },

  listText(data) { return 'Pedido del ' + data.now.toLocaleDateString('es-MX') + '\n' + this.chosen(data).map(({ r, n }) => '• ' + r.name + ': ' + this.boxes(n, r.box) + (r.box > 1 ? ' de ' + r.box : '')).join('\n'); },
  async copy(say) {
    const text = this.listText(this.analyze());
    try { await navigator.clipboard.writeText(text); say('Lista copiada. Ya puedes pegarla en un mensaje o en tus notas.'); }
    catch { window.prompt('Copia la lista:', text); }
  },
  placeOrder(again, say) {
    const data = this.analyze(), chosen = this.chosen(data); if (!chosen.length) return;
    if (!confirm('¿Anotar este pedido como «en camino»?\n\n' + this.listText(data) + '\n\nEs solo una nota para ti: el sistema no le manda nada a nadie.')) return;
    const state = this.state();
    // Se limpian los pedidos ya recibidos para que la lista no crezca sin fin.
    state.orders = state.orders.filter(o => data.orders.some(x => x.id === o.id));
    state.orders.push({ id: crypto.randomUUID(), createdAt: data.now.toISOString(), items: chosen.map(({ r, n }) => ({ productId: r.id, name: r.name, box: r.box, units: n * r.box, arrives: r.plan.arrives.toISOString() })) });
    this.save(state); this.qty.clear(); again(); say('Pedido anotado. Cuando llegue, regístralo en Surtidos.');
  }
};
