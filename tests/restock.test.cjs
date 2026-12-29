const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm'); const fs = require('node:fs'); const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const F = vm.runInThisContext('(()=>{' + read('services/restock-forecast.js') + ';return RestockForecast})()');
globalThis.RestockForecast = F;
const C = vm.runInThisContext('(()=>{' + read('services/restock-calendar.js') + ';return RestockCalendar})()');
const NOW = new Date(2026, 11, 28, 9, 0, 0); // lunes
const at = (ago, hour = 12) => { const d = F.addDays(NOW, -ago); d.setHours(hour); return d; };
const steady = (days, qty = 24, from = 1) => Array.from({ length: days }, (_, i) => ({ date: at(i + from), qty, ticket: 't' + i }));
const weekly = { days: [], lead: 2, every: 7 };
const plan = F.schedule(weekly, NOW);

test('una venta de un cartón de 24 cuenta 24 piezas; anuladas no cuentan y devoluciones restan', () => {
  const map = F.linesByProduct([
    { id: 'a', fecha: at(1), items: [{ productId: 'p', quantity: 24, isCarton: true, unidadesPorCarton: 24 }] },
    { id: 'b', fecha: at(1), status: 'cancelada', items: [{ productId: 'p', quantity: 48 }] },
    { id: 'c', fecha: at(1), items: [{ productId: 'p', quantity: -4 }] }
  ]);
  assert.equal(map.get('p').reduce((s, l) => s + l.qty, 0), 20);
});
test('con 15 días de historial divide entre 15 y no entre 30', () => {
  const f = F.demand({ lines: steady(15), now: NOW });
  assert.equal(f.history, 15); assert.ok(Math.abs(f.base - 24) < 0.01);
});
test('con pocos datos no inventa y usa el mínimo', () => {
  const f = F.demand({ lines: steady(10), now: NOW }); assert.equal(f.enough, false);
  assert.equal(F.suggest({ f, stock: 5, box: 12, minimum: 48, plan, now: NOW }).boxes, 4);
  assert.equal(F.suggest({ f, stock: 60, box: 12, minimum: 48, plan, now: NOW }).boxes, 0);
});
test('una semana agotado no baja la venta esperada', () => {
  const lines = steady(56).filter(l => { const ago = F.dayDiff(NOW, l.date); return ago < 3 || ago > 9; });
  const soldOut = new Set(Array.from({ length: 7 }, (_, i) => F.dateKey(at(i + 3))));
  assert.ok(F.demand({ lines, now: NOW }).base < 20);
  assert.ok(Math.abs(F.demand({ lines, now: NOW, soldOut }).base - 24) < 0.01);
});
test('deduce los días agotados desde existencias, ventas y surtidos', () => {
  const lines = [{ date: at(1), qty: 10, ticket: 'x' }, { date: at(9), qty: 5, ticket: 'y' }];
  const entries = [{ occurredAt: at(4), units: 40 }];
  const out = F.inferSoldOut({ stock: 30, lines, entries, now: NOW });
  assert.deepEqual([...out].sort(), [8, 7, 6, 5].map(n => F.dateKey(at(n))).sort());
  assert.equal(F.inferSoldOut({ stock: 31, lines, entries, now: NOW }).size, 0);
});
test('una venta enorme se avisa y no infla los demás días, aun con pocos tickets', () => {
  const lines = steady(20); lines.push({ date: at(2), qty: 1440, ticket: 'fiesta' });
  const f = F.demand({ lines, now: NOW });
  assert.equal(f.unusual.length, 1); assert.equal(f.unusual[0].qty, 1440); assert.ok(f.base < 33);
});
test('lo que ya viene en camino no se vuelve a sugerir', () => {
  const f = F.demand({ lines: steady(56), now: NOW }), base = { f, stock: 24, box: 24, plan, now: NOW };
  const first = F.suggest(base); assert.equal(first.status, 'pide-hoy'); assert.equal(first.boxes, 8);
  assert.equal(F.suggest({ ...base, pending: first.pieces }).boxes, 0);
});
test('sábado pesa más y un evento sube la sugerencia', () => {
  const lines = steady(56).map(l => ({ ...l, qty: l.date.getDay() === 6 ? 72 : 24 })), f = F.demand({ lines, now: NOW });
  assert.ok(f.factor[6] > 1.8 && f.factor[2] < 1);
  const base = { f, stock: 0, box: 12, plan, now: NOW };
  assert.ok(F.suggest({ ...base, boost: () => 1.5 }).boxes > F.suggest(base).boxes);
});
test('entregas fijas: el último día para alcanzar el camión avisa hoy', () => {
  // Entrega jueves, tarda 3 días: hoy lunes es el último día; mañana ya sería el otro jueves.
  const p = F.schedule({ days: [4], lead: 3 }, NOW);
  assert.equal(p.arrivesIn, 3); assert.equal(p.horizon, 10); assert.equal(p.riskIn, 10);
  const f = F.demand({ lines: steady(56), now: NOW });
  assert.equal(F.suggest({ f, stock: 24 * 6, box: 24, plan: p, now: NOW }).status, 'pide-hoy');
  const q = F.schedule({ days: [4], lead: 1 }, NOW);
  assert.equal(F.suggest({ f, stock: 24 * 6, box: 24, plan: q, now: NOW }).status, 'proximo');
});
test('avisa cuando se vende más y no por casualidad', () => {
  const lines = steady(56).map(l => ({ ...l, qty: F.dayDiff(NOW, l.date) <= 7 ? 36 : 24 }));
  const f = F.demand({ lines, now: NOW }); assert.ok(f.rising && Math.abs(f.trend - 0.5) < 0.01);
  assert.equal(F.demand({ lines: steady(56), now: NOW }).rising, false);
});
test('el dinero alcanza primero para lo urgente y un producto sin costo no se borra', () => {
  const r = F.fitBudget([{ id: 'a', boxes: 5, boxCost: 100, dailyGain: 90 }, { id: 'b', boxes: 5, boxCost: 100, dailyGain: 10, urgent: true }, { id: 'c', boxes: 3, boxCost: null }], 700);
  assert.deepEqual([r.boxes.get('a'), r.boxes.get('b'), r.boxes.get('c'), r.left], [2, 5, 3, 0]);
});

test('calendario: Pascua, puentes, Xaltocan y año nuevo caen en su fecha', () => {
  const list = C.between(new Date(2026, 11, 20), new Date(2027, 11, 31), 'Barrio Xaltocan'), of = id => list.filter(e => e.id === id).map(e => e.from + '/' + e.to);
  assert.deepEqual(of('semana-santa'), ['2027-03-25/2027-03-28']);
  assert.deepEqual(of('patronal'), ['2027-01-31/2027-02-10']);
  assert.deepEqual(of('puente-febrero'), ['2027-01-30/2027-02-01']);
  assert.ok(of('fin-de-ano').includes('2026-12-30/2027-01-01'));
  assert.equal(C.between(NOW, F.addDays(NOW, 60), '').some(e => e.id === 'patronal'), false);
  assert.ok(C.DRY.every(d => C.ZONES.includes(d.zone) && d.from <= d.to));
});
test('aprende de las ventas propias cuánto sube una fiesta y después no infla los días normales', () => {
  const now = new Date(2026, 8, 25, 9), lines = Array.from({ length: 400 }, (_, i) => { const d = F.addDays(now, -i - 1); d.setHours(12); return { date: d, qty: 24, ticket: 't' + i }; });
  lines.forEach(l => { const k = F.dateKey(l.date).slice(5); if (k >= '09-14' && k <= '09-16') l.qty = 60; });
  const events = C.between(F.addDays(now, -420), F.addDays(now, 60), ''), daily = F.series({ lines, now }), { total, closed } = F.closedDays([daily]);
  const learned = F.learn({ total, closed, events, now });
  assert.equal(learned.get('patrias').times, 2); assert.ok(Math.abs(learned.get('patrias').mult - (1.4 + 2.5 * 2) / 3) < 0.05);
  assert.ok(learned.get('quincena') === undefined || Math.abs(learned.get('quincena').mult - 1) < 0.02);
  const effects = C.effects(events, learned), k = d => effects.get(d)?.mult ?? 1;
  const f = F.demand({ data: daily, now, effect: k }); assert.ok(f.base > 22 && f.base < 26, String(f.base));
  assert.equal(C.effects(events, learned, { patrias: 10 }).get('2026-09-15').mult, 1.1);
});
test('la venta de Año Nuevo no cambia lo que se espera de un día normal', () => {
  const now = new Date(2027, 0, 12, 9), lines = Array.from({ length: 40 }, (_, i) => { const d = F.addDays(now, -i - 1); d.setHours(12); return { date: d, qty: F.dateKey(d) === '2027-01-01' ? 240 : 24, ticket: 't' + i }; });
  for (let n = 0; n < 9; n++) lines.push({ ...lines.find(l => l.qty === 240), qty: 24, ticket: 'extra' + n });
  const events = C.between(F.addDays(now, -420), F.addDays(now, 60), ''), data = F.series({ lines, now }), { total, closed } = F.closedDays([data]);
  const effects = C.effects(events, F.learn({ total, closed, events, now }));
  const f = F.demand({ data, now, effect: k => effects.get(k)?.mult ?? 1, closed: k => closed.has(k) || C.isParty(effects.get(k)) });
  assert.equal(C.isParty(effects.get('2027-01-01')), true); assert.equal(C.isParty(effects.get('2026-12-20')), false);
  const friday = f.on(new Date(2027, 0, 15)); assert.ok(friday > 20 && friday < 27, String(friday));
});
test('compara con el año pasado y lo ajusta al crecimiento del negocio', () => {
  const now = new Date(2028, 4, 2, 9), lines = [];
  // Primer año 10 diarias, segundo año 20 (creció al doble). En mayo se vende 50 % más.
  for (let i = 1; i <= 500; i++) { const d = F.addDays(now, -i); d.setHours(12); lines.push({ date: d, qty: (i > 365 - 60 ? 10 : 20) * (d.getMonth() === 4 ? 1.5 : 1), ticket: 't' + i }); }
  const data = F.series({ lines, now }), { total, closed } = F.closedDays([data]);
  const s = F.season({ total, closed, now, horizon: 9 }); assert.equal(s.years, 1); assert.ok(s.mult > 1.15 && s.mult < 1.27, String(s.mult));
  const y = F.lastYear({ data, now, horizon: 9 }); assert.equal(y.sold, 135); assert.ok(y.growth > 0.9);
  // Espera más que el año pasado (15 diarias), porque parte de lo que vende hoy.
  assert.ok(F.demand({ data, now }).base * s.mult > 22);
  assert.equal(F.season({ total: new Map(), closed, now }).mult, 1); assert.equal(F.lastYear({ data: F.series({ lines: lines.slice(0, 60), now }), now }), null);
});
test('el calendario calcula solo cualquier año', () => {
  for (const [year, holy, patron] of [[2028, '2028-04-13', '2028-02-20'], [2029, '2029-03-29', '2029-02-04'], [2035, '2035-03-22', '2035-01-28']]) {
    const list = C.between(new Date(year, 0, 1), new Date(year, 11, 31), 'Barrio Xaltocan'), of = id => list.find(e => e.id === id && e.from.startsWith(String(year)));
    assert.equal(of('semana-santa').from, holy); assert.equal(of('patronal').from, patron); assert.ok(of('patrias') && of('puente-marzo') && of('padre'));
  }
});
test('la ley seca no cuenta como falta de demanda ni pide para esos días', () => {
  const dry = new Set(Array.from({ length: 6 }, (_, i) => F.dateKey(at(i + 2)))), lines = steady(56).filter(l => !dry.has(F.dateKey(l.date)));
  assert.ok(Math.abs(F.demand({ lines, now: NOW, closed: k => dry.has(k) }).base - 24) < 0.01);
  const f = F.demand({ lines: steady(56), now: NOW }), base = { f, stock: 0, box: 24, plan, now: NOW };
  assert.equal(F.suggest(base).boxes - F.suggest({ ...base, boost: d => F.dayDiff(d, NOW) >= 3 && F.dayDiff(d, NOW) <= 5 ? 0 : 1 }).boxes, 3);
});
test('la probabilidad de agotarse es coherente', () => {
  assert.equal(F.shortage(100, 20, 0), 1); assert.ok(Math.abs(F.shortage(100, 20, 100) - 0.49) < 0.03);
  assert.ok(Math.abs(F.shortage(100, 20, F.gammaUpper(100, 20, 1.65)) - 0.05) < 0.002);
  assert.ok(F.shortage(100, 20, 300) < 0.001);
});

// ---------- Integración con el almacenamiento de la app ----------
function app(role = 'admin') {
  const values = new Map(), storage = { getItem: k => values.has(k) ? values.get(k) : null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
  const context = vm.createContext({ crypto: require('node:crypto').webcrypto, TextEncoder, TextDecoder, localStorage: storage, AppStorage: storage, console, setTimeout, clearTimeout, setInterval() {}, URLSearchParams, CustomEvent: class {}, window: { addEventListener() {}, dispatchEvent() {} }, navigator: {}, document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] } });
  for (const f of ['services/storage.js', 'services/auth.js', 'services/operations.js', 'db/database.js', 'services/salesLog.js', 'services/restock-forecast.js', 'services/restock-calendar.js', 'js/restock.js']) vm.runInContext(read(f), context);
  const products = [{ id: 'p1', nombre: '<b>Corona</b>', presentacion: 'media', marca: 'Corona', precio: 20, precioCarton: 400, costoCarton: 300, unidadesPorCarton: 24, stock: 48, stockMinimo: 5, activo: true }, { id: 'p2', nombre: 'Agotada', precio: 20, unidadesPorCarton: 12, stock: 0, stockMinimo: 5, activo: true }];
  const now = new Date(), sales = Array.from({ length: 40 }, (_, i) => { const d = F.addDays(now, -i - 1); d.setHours(12); return { id: 's' + i, fecha: d.toISOString(), total: 400, status: 'completada', items: [{ productId: 'p1', quantity: 24, unidadesPorCarton: 24 }] }; });
  const cycles = [{ id: 'c', status: 'open', startDate: '2026-12-01', endDate: '2026-12-08', initialStock: { p1: 10 }, products: {}, entries: [], finalStockDraft: {} }];
  context.CashSession = { getActiveSession: () => ({ role, name: 'x' }) };
  context.seed = JSON.stringify({ products, sales, cycles });
  vm.runInContext(`WriteGuard.ready=true;DataStore.mirror=async()=>{};{const s=JSON.parse(seed);DataStore.setItem('cerveceria_products',JSON.stringify(s.products));DataStore.setItem('cerveceria_sales',JSON.stringify(s.sales));DataStore.setItem('cerveceria_inventory_cycles',JSON.stringify(s.cycles));DataStore.setItem('cerveceria_cuts','[{"id":"corte"}]');}confirm=()=>true;`, context);
  return { context, values, run: c => vm.runInContext(c, context), state: () => JSON.parse(values.get('cerveceria_state_v2')) };
}
const without = s => { const c = { ...s }; delete c.cerveceria_restock_v1; return c; };

test('calcular, anotar agotados, configurar y pedir no altera ventas, productos, cortes ni ciclos', () => {
  const e = app(), before = without(e.state());
  e.run(`Restock.analyze();Restock.alerts();Restock.markSoldOut();const s=Restock.state();s.rule={days:[4],lead:1,every:7};Restock.save(s);Restock.placeOrder(()=>{},()=>{})`);
  const after = e.state();
  assert.deepEqual(without(after), before);
  const own = JSON.parse(after.cerveceria_restock_v1);
  assert.equal(own.orders.length, 1); assert.equal(own.soldOut.p2.length, 1); assert.equal(own.soldOut.p1, undefined);
});
test('un pedido se descuenta al registrarse el surtido y se pregunta si se atrasa', () => {
  const e = app();
  const boxes = e.run(`Restock.analyze().rows.find(r=>r.id==='p1').boxes`); assert.ok(boxes > 0);
  e.run(`Restock.placeOrder(()=>{},()=>{})`);
  assert.equal(e.run(`Restock.analyze().rows.find(r=>r.id==='p1').boxes`), 0);
  assert.equal(e.run(`Restock.alerts().some(a=>/Pide hoy: <b>Corona/.test(a.title))`), false);
  assert.ok(e.run(`{const later=new Date();later.setDate(later.getDate()+10);Restock.alerts(Restock.analyze(later)).some(a=>a.title==='¿Ya llegó tu pedido?')}`));
  e.run(`{const c=Database.getInventoryCycles();for(const i of Restock.state().orders[0].items)c[0].entries.push({productId:i.productId,units:i.units,occurredAt:new Date(Date.now()+1000).toISOString()});DataStore.setItem('cerveceria_inventory_cycles',JSON.stringify(c))}`);
  assert.equal(e.run('Restock.analyze().orders.length'), 0);
});
test('un producto sin costo se sugiere igual, los nombres se escapan y el empleado no configura', () => {
  const e = app(), row = e.run(`Restock.analyze().rows.find(r=>r.id==='p2')`);
  assert.equal(row.boxCost, null); assert.equal(row.boxes, 1);
  const html = e.run(`{const r=Restock.analyze();r.rows.map(x=>Restock.rowHtml(x,r)).join('')}`);
  assert.ok(html.includes('&lt;b&gt;Corona') && !html.includes('<b>Corona'));
  assert.throws(() => app('employee').run('Restock.save(Restock.state())'), /administrador/);
});
test('la ley seca publicada solo se aplica si el dueño la confirma', () => {
  const e = app(); e.run(`{const s=Restock.state();s.zone='Barrio Xaltocan';Restock.save(s)}`);
  e.context.day = new Date(2027, 0, 25, 9).getTime();
  const pend = () => e.run('Restock.dryPending({now:new Date(day),state:Restock.state()}).length');
  assert.equal(pend(), 2); assert.equal(e.run(`Restock.analyze(new Date(day)).noSale.size`), 0);
  e.run(`{const s=Restock.state();s.events.push({id:'x',source:'seca-2027-xaltocan-2',closed:true,name:'Ley seca',from:'2027-02-01',to:'2027-02-14'});s.dryNo.push('seca-2027-xaltocan-1');Restock.save(s)}`);
  assert.equal(pend(), 0); assert.equal(e.run(`Restock.analyze(new Date(day)).noSale.size`), 14);
});
test('Ventas no muestra sugerencias: solo hay una campanita en Surtidos', () => {
  const source = read('js/app.js'), surtidos = source.slice(source.indexOf("case 'surtidos'"), source.indexOf("case 'restock'"));
  assert.ok(!source.includes('restock-alerts')); assert.ok(surtidos.includes('restock-bell')); assert.equal(source.split('id="restock-bell"').length, 2);
});
test('un estado propio dañado no impide abrir ni vender', () => {
  const e = app(); e.run(`DataStore.setItem('cerveceria_restock_v1','{roto')`);
  assert.ok(e.run('Restock.analyze().rows.length') === 2);
});
test('calcula rápido con un año de ventas', () => {
  const e = app();
  e.run(`{const a=[];for(let i=0;i<20000;i++)a.push({id:'v'+i,status:'completada',fecha:new Date(Date.now()-i*1500000).toISOString(),total:1,items:[{productId:'p1',quantity:12}]});DataStore.setItem('cerveceria_sales',JSON.stringify(a))}`);
  const t = Date.now(); e.run('Restock.alerts()'); const ms = Date.now() - t; assert.ok(ms < 2000, ms + ' ms'); console.log('20 000 ventas: ' + ms + ' ms');
});
