// Fechas que mueven la venta de cerveza en México y Xochimilco. Solo datos y cuentas; no guarda nada.
// Los porcentajes son un PUNTO DE PARTIDA prudente, no una medición de esta tienda: en cuanto hay
// ventas propias en esas fechas, RestockForecast.learn() los corrige con lo que de verdad pasó.
const RestockCalendar = (() => {
  const key = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const make = (y, m, d) => new Date(y, m - 1, d);
  const shift = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const nth = (y, m, weekday, n) => { const first = make(y, m, 1); return shift(first, (weekday - first.getDay() + 7) % 7 + 7 * (n - 1)); };
  // Domingo de Pascua (algoritmo gregoriano de Meeus/Jones/Butcher).
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return make(y, Math.floor((h + l - 7 * m + 114) / 31), (h + l - 7 * m + 114) % 31 + 1);
  }

  // Fiesta patronal por barrio o pueblo, según la página de la alcaldía Xochimilco.
  const ZONES = {
    'Barrio El Rosario': [10, 7], 'Barrio Santa Crucita': [5, 3], 'Barrio San Pedro': [6, 28], 'Barrio San Juan': [6, 24], 'Barrio San Antonio': [6, 13], 'Barrio San Marcos': [4, 25],
    'Barrio La Santísima': [6, 2], 'Barrio San Cristóbal': [7, 25], 'Barrio San Lorenzo': [8, 10], 'Barrio La Asunción': [8, 15], 'Barrio Caltongo': [10, 4], 'Barrio San Diego': [11, 13],
    'Barrio La Concepción Tlacoapa': [12, 8], 'Barrio La Guadalupita': [12, 12], 'Barrio Belem': [12, 25], 'Barrio San Esteban': [12, 26], 'Barrio Xaltocan': 'xaltocan', 'Barrio Santa Inés': [1, 21],
    'Pueblo San Gregorio Atlapulco': [3, 12], 'Pueblo San Lorenzo Atemoaya': [8, 10], 'Pueblo San Lucas Xochimanca': [10, 18], 'Pueblo San Luis Tlaxialtemalco': [8, 19], 'Pueblo San Mateo Xalpa': [9, 21], 'Pueblo San Andrés Ahuayucan': [11, 30],
    'Pueblo San Francisco Tlalnepantla': [10, 4], 'Pueblo Santa Cecilia Tepetlapa': [11, 22], 'Pueblo Santa Cruz Acalpixca': [5, 3], 'Pueblo Santa Cruz Xochitepec': [5, 3], 'Pueblo Santa María Nativitas': [9, 8], 'Pueblo Santa María Tepepan': [8, 15], 'Pueblo Santiago Tepalcatlalpan': [7, 15], 'Pueblo Santiago Tulyehualco': [7, 25]
  };

  // Ley seca ya publicada en prensa con base en la Gaceta Oficial (consultada el 28/12/2026).
  // Nunca se aplica sola: el dueño confirma si le toca, porque depende de su calle.
  const DRY = [
    { id: 'seca-2027-nativitas', zone: 'Pueblo Santa María Nativitas', from: '2027-01-05', to: '2027-01-10' },
    { id: 'seca-2027-tepetlapa', zone: 'Pueblo Santa Cecilia Tepetlapa', from: '2027-01-16', to: '2027-01-18' },
    { id: 'seca-2027-santa-ines', zone: 'Barrio Santa Inés', from: '2027-01-16', to: '2027-01-21' },
    { id: 'seca-2027-xaltocan-1', zone: 'Barrio Xaltocan', from: '2027-01-30', to: '2027-01-30' },
    { id: 'seca-2027-xaltocan-2', zone: 'Barrio Xaltocan', from: '2027-02-01', to: '2027-02-14' }
  ];

  function patron(zone, y) {
    const date = ZONES[zone];
    if (!date) return null;
    // Xaltocan: dos domingos antes del Miércoles de Ceniza.
    return date === 'xaltocan' ? shift(easter(y), -56) : make(y, date[0], date[1]);
  }

  function year(y, zone) {
    const e = easter(y), list = [];
    const add = (id, name, from, to, percent, extra = {}) => list.push({ id, name, from: key(from), to: key(to), percent, ...extra });
    // Kantar reportó 7.9 litros en diciembre contra 6.1 en un mes normal: cerca de 30 % más.
    add('decembrina', 'Temporada decembrina', make(y, 12, 12), make(y, 12, 30), 25);
    add('navidad', 'Nochebuena', make(y, 12, 23), make(y, 12, 24), 40);
    add('fin-de-ano', 'Fin de año y Año Nuevo', make(y, 12, 30), make(y + 1, 1, 1), 50);
    add('super-bowl', 'Super Bowl', nth(y, 2, 0, 2), nth(y, 2, 0, 2), 15);
    add('candelaria', 'La Candelaria y cambio de mayordomía del Niñopa', make(y, 2, 2), make(y, 2, 2), 15);
    add('puente-febrero', 'Puente de febrero', shift(nth(y, 2, 1, 1), -2), nth(y, 2, 1, 1), 15);
    add('puente-marzo', 'Puente de marzo', shift(nth(y, 3, 1, 3), -2), nth(y, 3, 1, 3), 15);
    add('flor-ejido', 'La Flor Más Bella del Ejido', shift(e, -14), shift(e, -7), 20, { approximate: true });
    add('semana-santa', 'Semana Santa', shift(e, -3), e, 30);
    add('trabajo', 'Día del Trabajo', make(y, 4, 30), make(y, 5, 1), 15);
    add('santa-cruz', 'Día de la Santa Cruz', make(y, 5, 3), make(y, 5, 3), 20);
    add('madres', 'Día de las Madres', make(y, 5, 9), make(y, 5, 10), 25);
    add('san-bernardino', 'San Bernardino de Siena, patrono de Xochimilco', make(y, 5, 20), make(y, 5, 20), 20);
    add('padre', 'Día del Padre', shift(nth(y, 6, 0, 3), -1), nth(y, 6, 0, 3), 25);
    add('patrias', 'Fiestas patrias', make(y, 9, 14), make(y, 9, 16), 40);
    add('muertos', 'Día de Muertos', make(y, 10, 31), make(y, 11, 2), 20);
    add('puente-noviembre', 'Puente de noviembre', shift(nth(y, 11, 1, 3), -2), nth(y, 11, 1, 3), 15);
    const saint = patron(zone, y);
    if (saint) add('patronal', 'Fiesta de tu zona: ' + zone.replace(/^(Barrio|Pueblo) /, ''), saint, ZONES[zone] === 'xaltocan' ? shift(saint, 10) : saint, 20, { patronal: true });
    return list;
  }
  // Quincena: empieza sin efecto y solo cuenta si las ventas propias lo demuestran.
  function paydays(from, to) {
    const list = [];
    for (let d = make(from.getFullYear(), from.getMonth() + 1, 1); d <= to; d = make(d.getFullYear(), d.getMonth() + 2, 1)) {
      const y = d.getFullYear(), m = d.getMonth() + 1, last = new Date(y, m, 0);
      [make(y, m, 15), last].forEach(p => list.push({ id: 'quincena', name: 'Quincena', from: key(p), to: key(shift(p, 1)), percent: 0, quiet: true }));
    }
    return list;
  }
  function between(from, to, zone) {
    const list = [];
    for (let y = from.getFullYear() - 1; y <= to.getFullYear(); y++) list.push(...year(y, zone));
    return [...list, ...paydays(from, to)].filter(e => e.to >= key(from) && e.from <= key(to)).sort((a, b) => a.from.localeCompare(b.from));
  }
  // Multiplicador de una fecha: manda el evento más específico (el más corto); la quincena solo si no hay otro.
  // own: porcentajes que puso el dueño { id: % }. learned: resultado de RestockForecast.learn().
  function effects(events, learned, own = {}) {
    const by = new Map(), size = e => Math.round((RestockForecast.parse(e.to) - RestockForecast.parse(e.from)) / 86400000) + (e.quiet ? 1000 : 0) - (e.owner ? 2000 : 0);
    [...events].sort((a, b) => size(b) - size(a)).forEach(e => {
      const info = learned.get(e.id), fixed = e.owner ? e.percent : own[e.id];
      const mult = fixed !== undefined ? 1 + fixed / 100 : info ? info.mult : 1 + e.percent / 100, times = info ? info.times : 0;
      // Lo no comprobado lleva más margen de duda que lo ya visto en esta tienda.
      const doubt = mult === 1 ? 0 : fixed !== undefined ? 0.1 : times ? 0.12 : 0.2;
      for (let d = RestockForecast.parse(e.from); key(d) <= e.to; d = shift(d, 1)) by.set(key(d), { event: e, mult, doubt, times, fixed: fixed !== undefined });
    });
    return by;
  }
  // Una fiesta corta no enseña cómo es un día normal: se aparta del promedio y solo sirve para aprender la fiesta.
  // Una temporada larga sí se usa, descontando su aumento.
  function isParty(entry) {
    return !!entry && !entry.event.quiet && Math.round((RestockForecast.parse(entry.event.to) - RestockForecast.parse(entry.event.from)) / 86400000) < 5;
  }
  return { between, effects, isParty, patron, easter, ZONES: Object.keys(ZONES), DRY };
})();
