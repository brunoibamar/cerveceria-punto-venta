// Ventas INVENTADAS para ver los avisos en la vista de prueba (?demo=1&resurtido=1). Solo en memoria.
const RestockDemo = {
  seed() {
    if (typeof DemoMode === 'undefined' || !DemoMode || new URLSearchParams(location.search).get('resurtido') !== '1') return;
    let n = 7; const random = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
    const make = (id, nombre, presentacion, marca, box, cost, price, stock, daily) => ({ id, nombre, presentacion, marca, categoria: 'cerveza', precio: Math.ceil(price / box) + 2, precioVenta: Math.ceil(price / box) + 2, precioCompra: cost ? cost / box : 0, costoPieza: cost ? cost / box : 0, costoCarton: cost, precioCarton: price, unidadesPorCarton: box, stock, stockMinimo: box * 2, coldStock: 0, coldCapacity: 24, activo: true, daily });
    const catalog = [make('d1', 'Corona', 'media', 'Corona', 24, 380, 450, 24 * 14, 6), make('d2', 'Victoria', 'media', 'Victoria', 24, 370, 440, 24 * 30, 4), make('d3', 'Mega Corona', '1.2 L', 'Corona', 12, 320, 470, 12 * 60, 3), make('d4', 'Modelo Especial', 'lata', 'Modelo', 24, 400, 480, 24 * 70, 5), make('d5', 'Tecate', 'lata', 'Tecate', 24, 0, 420, 24 * 9, 2), make('d6', 'Indio', 'media', 'Indio', 24, 360, 430, 24 * 12, 0)];
    const sales = [], now = new Date();
    const add = (p, date, boxes) => sales.push({ id: 'demo-' + sales.length, fecha: date.toISOString(), status: 'completada', total: boxes * p.precioCarton, paymentMethod: 'efectivo', paymentBreakdown: { efectivo: boxes * p.precioCarton, tarjeta: 0, transferencia: 0 }, items: [{ productId: p.id, nombre: p.nombre, quantity: boxes * p.unidadesPorCarton, precio: p.precio, precioCarton: p.precioCarton, unidadesPorCarton: p.unidadesPorCarton, isCarton: true, costoTotal: p.costoCarton ? boxes * p.costoCarton : null }] });
    for (let ago = 430; ago > 0; ago--) catalog.forEach(p => {
      const day = new Date(now); day.setDate(day.getDate() - ago);
      const busy = { 5: 1.6, 6: 2.2, 0: 1.3 }[day.getDay()] || 0.8, rise = p.id === 'd2' && ago <= 7 ? 1.6 : 1;
      let left = Math.round(p.daily * (1 - ago / 430 * 0.25) * busy * rise * (0.8 + random() * 0.4)) || (p.id === 'd6' && ago === 40 ? 2 : 0);
      while (left > 0) { const q = Math.min(left, 1 + Math.floor(random() * 3)); day.setHours(11 + Math.floor(random() * 9), Math.floor(random() * 60)); add(p, day, q); left -= q; }
    });
    const party = new Date(now); party.setDate(party.getDate() - 2); party.setHours(17, 0); add(catalog[3], party, 60);
    Database.saveProducts(catalog.map(({ daily, ...p }) => p)); Database.saveSales(sales);
  }
};
