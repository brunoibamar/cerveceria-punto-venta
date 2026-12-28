// Pronóstico de resurtido. Funciones puras: reciben datos y devuelven sugerencias.
// Aquí no se lee ni se escribe el almacenamiento. Todo se calcula en PIEZAS.
const RestockForecast = (() => {
  const DAY = 86400000;
  const VOID = ['cancelada', 'cancelado', 'anulada', 'anulado', 'cancelled', 'canceled', 'void'];
  const startOf = value => { const d = new Date(value); d.setHours(0, 0, 0, 0); return d; };
  const addDays = (value, n) => { const d = startOf(value); d.setDate(d.getDate() + n); return d; };
  const dayDiff = (a, b) => Math.round((startOf(a) - startOf(b)) / DAY);
  const dateKey = value => { const d = new Date(value); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const sum = list => list.reduce((a, b) => a + b, 0);
  const mean = list => list.length ? sum(list) / list.length : 0;
  const sorted = list => [...list].sort((a, b) => a - b);
  const median = list => { const s = sorted(list), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

  // Agrupa las ventas válidas por producto: { id: [{ date, qty, ticket }] } en piezas.
  function linesByProduct(sales) {
    const map = new Map();
    (Array.isArray(sales) ? sales : []).forEach((sale, index) => {
      if (!sale || VOID.includes(String(sale.status || '').toLowerCase())) return;
      const date = new Date(sale.fecha || sale.date || '');
      if (isNaN(date)) return;
      (Array.isArray(sale.items) ? sale.items : []).forEach(item => {
        if (!item || item.productId === undefined || item.productId === null) return;
        const qty = Number(item.quantity !== undefined ? item.quantity : item.cantidad);
        if (!Number.isFinite(qty) || qty === 0) return;
        const id = String(item.productId);
        if (!map.has(id)) map.set(id, []);
        map.get(id).push({ date, qty, ticket: sale.id || 'sin-id-' + index });
      });
    });
    return map;
  }

  // Días completos sin existencias deducidos hacia atrás desde el stock actual.
  // Solo se acepta un saldo exactamente en cero: ante la duda, el día cuenta como normal.
  function inferSoldOut({ stock, lines, entries = [], now }) {
    const out = new Set();
    const events = [
      ...lines.map(l => ({ at: new Date(l.date), change: -l.qty })),
      ...entries.map(e => ({ at: new Date(e.occurredAt), change: Number(e.units) || 0 }))
    ].filter(e => !isNaN(e.at) && e.at <= now).sort((a, b) => b.at - a.at);
    let balance = Number(stock) || 0, until = addDays(now, 1);
    for (const event of events) {
      if (balance === 0) for (let d = addDays(event.at, 1); d < startOf(until); d = addDays(d, 1)) out.add(dateKey(d));
      balance -= event.change;
      until = event.at;
    }
    return out;
  }

  // Venta esperada de UN producto. window: días de historial que se consideran.
  function demand({ lines, now = new Date(), soldOut = new Set(), window = 56 }) {
    const today = startOf(now);
    const soldToday = Math.max(0, sum(lines.filter(l => l.date >= today && l.date <= now).map(l => l.qty)));
    const past = lines.filter(l => l.date < today);
    const first = past.reduce((min, l) => !min || l.date < min ? l.date : min, null);
    const history = first ? Math.min(window, dayDiff(now, first)) : 0;
    const none = { enough: false, history, soldToday, unusual: [], trend: null, rising: false };
    if (history < 14) return none;
    const from = addDays(now, -history), tickets = new Map();
    past.forEach(l => {
      if (l.date < from) return;
      const t = tickets.get(l.ticket) || { d: l.date, qty: 0 };
      t.qty += l.qty; tickets.set(l.ticket, t);
    });
    const valid = [...tickets.values()].filter(t => t.qty > 0);
    if (valid.length < 5) return none;
    // Una fiesta no debe inflar todos los días: se recorta y se informa aparte.
    const sizes = sorted(valid.map(t => t.qty));
    const top = Math.max(median(sizes) * 6, (sizes[Math.floor((sizes.length - 1) * 0.97)] || 0) * 1.5);
    const unusual = [];
    const days = Array.from({ length: history }, (_, i) => { const d = addDays(from, i); return { d, qty: 0, out: soldOut.has(dateKey(d)) }; });
    valid.forEach(t => {
      const row = days[dayDiff(t.d, from)];
      if (!row) return;
      if (t.qty > top) unusual.push({ date: t.d, qty: t.qty });
      row.qty += Math.min(t.qty, top);
    });
    // Un día agotado no significa que nadie quiso comprar. Si aun así vendió más que lo normal, sí informa.
    const normal = mean(days.filter(x => !x.out).map(x => x.qty));
    const ok = days.filter(x => !x.out || x.qty > normal);
    if (ok.length < 10) return none;
    const level = (n, skip = 0) => mean(ok.filter(x => { const ago = dayDiff(now, x.d); return ago > skip && ago <= skip + n; }).map(x => x.qty));
    const has = (n, skip = 0) => ok.filter(x => { const ago = dayDiff(now, x.d); return ago > skip && ago <= skip + n; }).length;
    const all = mean(ok.map(x => x.qty));
    const base = history >= 28 && has(14) >= 7 ? level(14) * 0.6 + all * 0.4 : all;
    // Cada día de la semana pesa distinto; con pocas semanas se acerca a 1 para no exagerar.
    const factor = Array.from({ length: 7 }, (_, w) => {
      const v = ok.filter(x => x.d.getDay() === w).map(x => x.qty), k = v.length / (v.length + 2);
      return all > 0 && v.length ? 1 + k * (mean(v) / all - 1) : 1;
    });
    const deviation = Math.sqrt(mean(ok.map(x => { const e = x.qty - all * factor[x.d.getDay()]; return e * e; })));
    const before = level(21, 7);
    const trend = history >= 28 && has(7) >= 5 && has(21, 7) >= 14 && before > 0 ? level(7) / before - 1 : null;
    // Con ventas pequeñas, 30 % puede ser casualidad: además debe superar la variación habitual.
    const rising = trend !== null && trend >= 0.3 && (level(7) - before) * Math.sqrt(7) > 1.3 * deviation;
    return { enough: true, history, base, factor, deviation, trend, rising, unusual, soldToday, on: d => base * factor[startOf(d).getDay()] };
  }

  // Días hasta que llega un pedido hecho el día `from`. days: 0 domingo … 6 sábado.
  function arrival(rule, from) {
    const lead = Math.max(0, Number(rule.lead) || 0);
    const days = Array.isArray(rule.days) ? rule.days : [];
    let date = addDays(from, lead);
    for (let i = 0; days.length && i < 7 && !days.includes(date.getDay()); i++) date = addDays(date, 1);
    return date;
  }

  function schedule(rule, now = new Date()) {
    const first = arrival(rule, now);
    const days = Array.isArray(rule.days) ? rule.days : [];
    let next = addDays(first, days.length ? 1 : Math.max(1, Number(rule.every) || 7));
    for (let i = 0; days.length && i < 7 && !days.includes(next.getDay()); i++) next = addDays(next, 1);
    // Si mañana ya no se alcanza el mismo camión, hoy es el último día para pedir.
    const tomorrow = arrival(rule, addDays(now, 1));
    return { arrives: first, next, ifTomorrow: tomorrow, arrivesIn: dayDiff(first, now), horizon: dayDiff(next, now), riskIn: dayDiff(tomorrow, now) };
  }

  // service: 1.28 ≈ 90 %, 1.65 ≈ 95 %. boost(fecha): multiplicador por evento.
  function suggest({ f, stock, pending = 0, box = 1, minimum = 0, plan, service = 1.65, boost = () => 1, now = new Date() }) {
    const size = Number.isInteger(box) && box > 1 ? box : 1;
    if (!f.enough) {
      const missing = stock + pending <= minimum ? Math.max(1, minimum - stock - pending) : 0;
      const boxes = Math.ceil(missing / size);
      return { status: 'sin-datos', boxes, pieces: boxes * size, days: null, runsOutOn: null };
    }
    const use = i => {
      const d = addDays(now, i), expected = f.on(d) * boost(d);
      return i === 0 ? Math.max(0, expected - f.soldToday) : expected;
    };
    const need = n => sum(Array.from({ length: n }, (_, i) => use(i)));
    const reserve = n => service * f.deviation * Math.sqrt(Math.max(1, n));
    let days = 0, left = stock;
    while (days < 90 && left > 0 && left >= use(days)) { left -= use(days); days++; }
    const target = need(plan.horizon) + reserve(plan.horizon);
    const missing = Math.max(0, target - stock - pending);
    const boxes = missing > 0 ? Math.ceil(missing / size - 1e-9) : 0;
    const urgent = boxes > 0 && stock + pending <= need(plan.riskIn) + reserve(plan.riskIn);
    return {
      status: urgent ? 'pide-hoy' : boxes > 0 ? 'proximo' : 'bien',
      boxes, pieces: boxes * size, days, runsOutOn: stock <= 0 ? startOf(now) : days < 90 ? addDays(now, days) : null,
      target, need: need(plan.horizon), reserve: reserve(plan.horizon)
    };
  }

  // Reparte el dinero: primero lo urgente y, dentro de eso, lo que más ganancia protege por peso.
  function fitBudget(rows, budget) {
    let left = Math.max(0, Number(budget) || 0);
    const rank = r => (r.urgent ? 1e9 : 0) + (Number(r.dailyGain) || 0) / Math.max(1, r.boxCost);
    const result = new Map();
    [...rows].sort((a, b) => rank(b) - rank(a)).forEach(r => {
      if (!(r.boxCost > 0)) { result.set(r.id, r.boxes); return; }
      const n = Math.min(r.boxes, Math.floor(left / r.boxCost + 1e-9));
      left -= n * r.boxCost; result.set(r.id, n);
    });
    return { boxes: result, left };
  }

  return { linesByProduct, inferSoldOut, demand, arrival, schedule, suggest, fitBudget, dateKey, addDays, dayDiff, startOf };
})();
