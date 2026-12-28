const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm'); const fs = require('node:fs'); const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const F = vm.runInThisContext('(()=>{' + read('services/restock-forecast.js') + ';return RestockForecast})()');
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

// ---------- Integración con el almacenamiento de la app ----------
function app(role = 'admin') {
  const values = new Map(), storage = { getItem: k => values.has(k) ? values.get(k) : null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
  const context = vm.createContext({ crypto: require('node:crypto').webcrypto, TextEncoder, TextDecoder, localStorage: storage, AppStorage: storage, console, setTimeout, clearTimeout, setInterval() {}, URLSearchParams, CustomEvent: class {}, window: { addEventListener() {}, dispatchEvent() {} }, navigator: {}, document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] } });
  for (const f of ['services/storage.js', 'services/auth.js', 'services/operations.js', 'db/database.js', 'services/salesLog.js', 'services/restock-forecast.js', 'js/restock.js']) vm.runInContext(read(f), context);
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
  const html = e.run(`{const r=Restock.analyze();r.rows.map(x=>Restock.rowHtml(x,r.now)).join('')}`);
  assert.ok(html.includes('&lt;b&gt;Corona') && !html.includes('<b>Corona'));
  assert.throws(() => app('employee').run('Restock.save(Restock.state())'), /administrador/);
});
test('un estado propio dañado no impide abrir ni vender', () => {
  const e = app(); e.run(`DataStore.setItem('cerveceria_restock_v1','{roto')`);
  assert.ok(e.run('Restock.analyze().rows.length') === 2);
});
test('calcula rápido con un año de ventas', () => {
  const e = app();
  e.run(`{const a=[];for(let i=0;i<20000;i++)a.push({id:'v'+i,fecha:new Date(Date.now()-i*1500000).toISOString(),total:1,items:[{productId:'p1',quantity:12}]});DataStore.setItem('cerveceria_sales',JSON.stringify(a))}`);
  const t = Date.now(); e.run('Restock.alerts()'); const ms = Date.now() - t; assert.ok(ms < 2000, ms + ' ms'); console.log('20 000 ventas: ' + ms + ' ms');
});
