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

  // Venta diaria de UN producto, en piezas y con las ventas fuera de lo común recortadas.
  function series({ lines, now = new Date(), limit = 1200 }) {
    const today = startOf(now), start = today.getTime();
    let soldToday = 0, first = null;
    const past = [];
    lines.forEach(l => {
      if (l.date >= today) { if (l.date <= now) soldToday += l.qty; return; }
      past.push(l); if (!first || l.date < first) first = l.date;
    });
    const history = first ? Math.min(limit, dayDiff(now, first)) : 0, from = addDays(now, -history), index = new Map();
    const days = Array.from({ length: history }, (_, i) => { const d = addDays(from, i), k = dateKey(d); index.set(k, i); return { d, key: k, weekday: d.getDay(), qty: 0 }; });
    const tickets = new Map();
    past.forEach(l => {
      if (l.date < from) return;
      const t = tickets.get(l.ticket) || { d: l.date, qty: 0 };
      t.qty += l.qty; tickets.set(l.ticket, t);
    });
    const valid = [...tickets.values()].filter(t => t.qty > 0), sizes = sorted(valid.map(t => t.qty)), unusual = [];
    // Una fiesta no debe inflar todos los días: se recorta y se informa aparte.
    const top = Math.max(median(sizes) * 6, (sizes[Math.floor((sizes.length - 1) * 0.97)] || 0) * 1.5);
    let recent = 0;
    valid.forEach(t => {
      const row = days[index.get(dateKey(t.d))];
      if (!row) return;
      if (start - t.d.getTime() <= 56 * DAY) recent++;
      if (t.qty > top) unusual.push({ date: t.d, qty: t.qty });
      row.qty += Math.min(t.qty, top);
    });
    return { days, history, recent, unusual, soldToday: Math.max(0, soldToday) };
  }

  // Días en que la tienda entera no vendió nada aunque ese día de la semana sí suele abrir.
  function closedDays(all) {
    const total = new Map();
    all.forEach(s => s.days.forEach(x => { const t = total.get(x.key) || { weekday: x.weekday, qty: 0 }; t.qty += x.qty; total.set(x.key, t); }));
    const open = Array(7).fill(0), seen = Array(7).fill(0);
    total.forEach(t => { seen[t.weekday]++; if (t.qty > 0) open[t.weekday]++; });
    const closed = new Set();
    total.forEach((t, k) => { if (!(t.qty > 0) && open[t.weekday] > seen[t.weekday] / 2) closed.add(k); });
    return { total, closed };
  }

  // Aprende cuánto cambia la venta en cada fecha comparando con los mismos días de la semana
  // alrededor. Con pocas repeticiones se queda cerca del punto de partida.
  function learn({ total, closed, events, now = new Date() }) {
    const today = dateKey(now), special = new Set(), result = new Map();
    const each = (e, fn) => { for (let d = parse(e.from); dateKey(d) <= e.to; d = addDays(d, 1)) fn(dateKey(d), d); };
    events.forEach(e => { if (!e.quiet) each(e, k => special.add(k)); });
    const seen = new Map();
    events.forEach(e => {
      if (!result.has(e.id)) result.set(e.id, { mult: 1 + e.percent / 100, times: 0 });
      let actual = 0, expected = 0;
      each(e, (k, d) => {
        const row = total.get(k);
        if (k >= today || !row || closed.has(k) || (e.quiet && special.has(k))) return;
        const around = [];
        for (let n = 7; n <= 56; n += 7) [-n, n].forEach(m => { const key = dateKey(addDays(d, m)), t = total.get(key); if (t && key < today && !closed.has(key) && !special.has(key)) around.push(t.qty); });
        if (around.length < 3) return;
        actual += row.qty; expected += mean(around.slice(0, 6));
      });
      if (expected > 0) { const list = seen.get(e.id) || []; list.push(Math.min(4, Math.max(0.3, actual / expected))); seen.set(e.id, list); }
    });
    seen.forEach((ratios, id) => {
      const prior = result.get(id).mult, quiet = id === 'quincena', weight = quiet ? 6 : 1;
      if (quiet && ratios.length < 4) return;
      result.set(id, { mult: (prior * weight + sum(ratios)) / (weight + ratios.length), times: ratios.length });
    });
    return result;
  }
  // Temporada: cómo cambió la venta en estas mismas semanas de años anteriores frente a las 4 semanas previas.
  // Es una proporción, no una cantidad: si el negocio creció o bajó, se aplica sobre lo que vende HOY.
  function season({ total, closed, skip = () => false, now = new Date(), horizon = 9 }) {
    const ratios = [];
    // 364 días = 52 semanas exactas: compara lunes con lunes y sábado con sábado.
    for (let back = 1; back <= 3; back++) {
      const base = addDays(now, -364 * back);
      const level = (from, to) => {
        const by = Array.from({ length: 7 }, () => []);
        for (let i = from; i < to; i++) { const d = addDays(base, i), k = dateKey(d), t = total.get(k); if (t && !closed.has(k) && !skip(k)) by[d.getDay()].push(t.qty); }
        return by.every(x => x.length) ? mean(by.map(mean)) : 0;
      };
      const before = level(-28, 0), after = level(-3, horizon + 7);
      if (before > 0 && after > 0) ratios.push(after / before);
    }
    if (!ratios.length) return { mult: 1, years: 0 };
    // Un solo año puede ser casualidad: pesa la mitad. Con más años pesa más.
    const mult = (1 + sum(ratios)) / (1 + ratios.length);
    return { mult: Math.min(1.6, Math.max(0.6, mult)), years: ratios.length };
  }

  // Lo que se vendió de un producto en las mismas fechas del año pasado y cuánto ha crecido desde entonces.
  function lastYear({ data, now = new Date(), horizon = 9 }) {
    const at = new Map(data.days.map(x => [x.key, x.qty]));
    const range = (from, n) => { let qty = 0; for (let i = 0; i < n; i++) { const v = at.get(dateKey(addDays(from, i))); if (v === undefined) return null; qty += v; } return qty; };
    const today = startOf(now), same = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
    const sold = range(same, horizon); if (sold === null) return null;
    const recent = range(addDays(now, -56), 56), old = range(addDays(now, -56 - 364), 56);
    return { sold, growth: old > 0 && recent !== null ? recent / old - 1 : null };
  }
  function parse(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }

  // Cuatro formas de estimar el nivel de venta; cada producto usa la que mejor le habría atinado.
  const MODELS = {
    mezcla: (short, long) => short * 0.6 + long * 0.4,
    estable: (short, long) => long,
    reciente: short => short,
    prudente: (short, long) => short * 0.3 + long * 0.7
  };
  function fit(values, end, model) {
    const start = Math.max(0, end - 56), by = Array.from({ length: 7 }, () => [0, 0]);
    let total = 0, n = 0;
    for (let i = start; i < end; i++) { const x = values[i]; if (!x.ok) continue; total += x.v; n++; by[x.weekday][0] += x.v; by[x.weekday][1]++; }
    const all = n ? total / n : 0;
    // Cada día de la semana pesa distinto; con pocas semanas se acerca a 1 para no exagerar.
    const factor = by.map(([t, c]) => all > 0 && c ? 1 + c / (c + 2) * (t / c / all - 1) : 1);
    // El nivel reciente se corrige por los días de la semana que le tocaron.
    let shortSum = 0, shortWeight = 0, square = 0;
    for (let i = start; i < end; i++) {
      const x = values[i]; if (!x.ok) continue;
      if (i >= end - 14) { shortSum += x.v; shortWeight += factor[x.weekday]; }
      const e = x.v - all * factor[x.weekday]; square += e * e;
    }
    const short = shortWeight >= 5 ? shortSum / shortWeight : all;
    return { base: end - start >= 28 ? MODELS[model](short, all) : all, factor, all, n, deviation: Math.sqrt(square / Math.max(1, n - 1)) };
  }

  // Examen con el pasado: se coloca en fechas anteriores, pronostica y compara con lo que ocurrió.
  function backtest(values, horizon) {
    const H = Math.max(1, Math.min(28, horizon)), end = values.length, results = {};
    Object.keys(MODELS).forEach(model => {
      let square = 0, abs = 0, base = 0, n = 0, oldest = end;
      for (let at = end - H; at >= 28 && n < 30; at -= 2) {
        const f = fit(values, at, model); let actual = 0, expected = 0, ok = 0;
        for (let i = at; i < at + H; i++) if (values[i].ok) { actual += values[i].v; expected += f.base * f.factor[values[i].weekday]; ok++; }
        if (ok < H * 0.6) continue;
        const e = (actual - expected) * H / ok; square += e * e; abs += Math.abs(e); base += actual * H / ok; n++; oldest = at;
      }
      results[model] = { n, mse: n ? square / n : Infinity, error: base > 0 ? abs / base : null, independent: n ? (end - oldest) / H : 0 };
    });
    let best = 'mezcla';
    // Solo cambia de método si la mejora es clara; una diferencia mínima suele ser casualidad.
    if (results.mezcla.n >= 8) Object.keys(MODELS).forEach(m => { if (results[m].mse < results[best].mse * (best === 'mezcla' ? 0.92 : 1)) best = m; });
    return { model: best, ...results[best] };
  }

  // Venta esperada de UN producto. effect(clave): multiplicador de esa fecha. closed(clave): no se podía vender.
  function demand({ lines, data, now = new Date(), soldOut = new Set(), effect = () => 1, closed = () => false, horizon = 9 }) {
    const s = data || series({ lines, now }), none = { enough: false, history: s.history, soldToday: s.soldToday, unusual: [], trend: null, rising: false };
    if (s.history < 14 || s.recent < 5) return none;
    const recent = s.days.slice(-150);
    const values = recent.map(x => ({ v: x.qty / Math.max(0.2, effect(x.key)), weekday: x.weekday, out: soldOut.has(x.key), ok: !closed(x.key) }));
    // Un día agotado no significa que nadie quiso comprar. Si aun así vendió más que lo normal, sí informa.
    const normal = mean(values.filter(x => x.ok && !x.out).map(x => x.v));
    values.forEach(x => { if (x.out && x.v <= normal) x.ok = false; });
    const end = values.length, test = backtest(values, horizon), f = fit(values, end, test.model);
    if (f.n < 10) return none;
    const part = (n, skip) => values.slice(Math.max(0, end - skip - n), end - skip).filter(x => x.ok);
    const level = list => { const w = sum(list.map(x => f.factor[x.weekday])); return w > 0 ? sum(list.map(x => x.v)) / w : 0; };
    const week = part(7, 0), before = part(21, 7), old = level(before);
    const trend = end >= 28 && week.length >= 5 && before.length >= 14 && old > 0 ? level(week) / old - 1 : null;
    // Con ventas pequeñas, 30 % puede ser casualidad: además debe superar la variación habitual.
    const rising = trend !== null && trend >= 0.3 && (level(week) - old) * Math.sqrt(7) > 1.3 * f.deviation;
    // Variación esperada en n días, ajustada con los errores reales del examen.
    const theory = n => f.deviation * f.deviation * n * (1 + n / f.n), H = Math.max(1, Math.min(28, horizon));
    const observed = test.n >= 4 && theory(H) > 0 ? test.mse / theory(H) : 1, trust = test.n >= 4 ? test.independent : 0;
    const scale = Math.min(6, Math.max(0.6, (trust * observed + 3) / (trust + 3)));
    return {
      enough: true, history: s.history, base: f.base, factor: f.factor, deviation: f.deviation, trend, rising, unusual: s.unusual, soldToday: s.soldToday,
      model: test.model, error: test.n >= 8 ? test.error : null, tests: test.n,
      spread: n => Math.sqrt(theory(n) * scale), on: d => f.base * f.factor[startOf(d).getDay()]
    };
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

  // La venta acumulada se modela con una distribución gamma (nunca negativa y con cola hacia arriba),
  // usando la aproximación de Wilson-Hilferty.
  function gammaUpper(average, sd, z) {
    if (!(average > 0)) return 0;
    if (!(sd > 0)) return average;
    const k = (average / sd) ** 2;
    return Math.max(average, average * Math.max(0, 1 - 1 / (9 * k) + z / (3 * Math.sqrt(k))) ** 3);
  }
  function normalTail(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z)), p = 0.3989423 * Math.exp(-z * z / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? p : 1 - p;
  }
  // Probabilidad de que la venta supere lo que hay.
  function shortage(average, sd, available) {
    if (!(average > 0)) return 0;
    if (available <= 0) return 1;
    if (!(sd > 0)) return average > available ? 1 : 0;
    const k = (average / sd) ** 2;
    return normalTail((Math.cbrt(available / average) - 1 + 1 / (9 * k)) * 3 * Math.sqrt(k));
  }

  // service: 1.28 ≈ 90 %, 1.65 ≈ 95 %, 2.05 ≈ 98 %. boost(fecha): multiplicador; doubt(fecha): qué tan incierto es.
  function suggest({ f, stock, pending = 0, box = 1, minimum = 0, plan, service = 1.65, boost = () => 1, doubt = () => 0, now = new Date() }) {
    const size = Number.isInteger(box) && box > 1 ? box : 1;
    if (!f.enough) {
      const missing = stock + pending <= minimum ? Math.max(1, minimum - stock - pending) : 0;
      const boxes = Math.ceil(missing / size);
      return { status: 'sin-datos', boxes, pieces: boxes * size, days: null, runsOutOn: null, risk: null };
    }
    const cache = [];
    const day = i => cache[i] || (cache[i] = (() => {
      const d = addDays(now, i), plain = f.on(d), full = plain * boost(d);
      return { plain, use: i === 0 ? Math.max(0, full - f.soldToday) : full, doubt: full * doubt(d) };
    })());
    const range = n => {
      let use = 0, plain = 0, unsure = 0;
      for (let i = 0; i < n; i++) { const x = day(i); use += x.use; plain += x.plain; unsure += x.doubt; }
      return { use, sd: Math.hypot(f.spread(Math.max(1, n)) * (plain > 0 ? use / plain : 1), unsure) };
    };
    let days = 0, left = stock;
    while (days < 90 && left > 0 && left >= day(days).use) { left -= day(days).use; days++; }
    const whole = range(plan.horizon), wait = range(plan.riskIn), now2 = range(Math.max(1, plan.arrivesIn));
    const target = gammaUpper(whole.use, whole.sd, service), available = stock + pending;
    const missing = Math.max(0, target - available), boxes = missing > 0 ? Math.ceil(missing / size - 1e-9) : 0;
    const urgent = boxes > 0 && available <= gammaUpper(wait.use, wait.sd, service);
    return {
      status: urgent ? 'pide-hoy' : boxes > 0 ? 'proximo' : 'bien',
      boxes, pieces: boxes * size, days, runsOutOn: stock <= 0 ? startOf(now) : days < 90 ? addDays(now, days) : null,
      risk: shortage(now2.use, now2.sd, available), riskNext: shortage(whole.use, whole.sd, available), target, need: whole.use, reserve: target - whole.use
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

  return { linesByProduct, inferSoldOut, series, closedDays, learn, season, lastYear, demand, shortage, gammaUpper, parse, arrival, schedule, suggest, fitBudget, dateKey, addDays, dayDiff, startOf };
})();
