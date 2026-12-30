'use strict';
/* Tests de app/logica.js — las funciones puras que antes vivían enterradas
   en app.js entre llamadas al DOM.

   Cada test de aquí es una trampa concreta que la app puede sufrir, no una
   comprobación de que JavaScript sabe sumar. Si alguno se puede borrar sin
   que nadie note nada, es que sobra. */

const { test } = require('node:test');
const assert = require('node:assert');
const L = require('../../app/logica.js');

/* --- fixtures -------------------------------------------------------------
   Pequeños a propósito: si un test necesita los 60 registros reales para
   decir algo, lo que falla no es el dato, es el diseño de la función. */

const ESTADO = {
  zonas: [
    { id: 'odiel',   nombre: 'Odiel',   estacionMarea: 'huelva-5', desfaseMinutos: 0 },
    { id: 'piedras', nombre: 'Piedras', estacionMarea: 'huelva-5', desfaseMinutos: 300 },
    { id: 'sinest',  nombre: 'Sin estación' },
  ],
  mareas: {
    estaciones: {
      'huelva-5': {
        nombre: 'Huelva',
        dias: [
          { fecha: '2026-08-28', eventos: [
            { tipo: 'bajamar',  local: '06:10' },
            { tipo: 'pleamar',  local: '12:30' },
            { tipo: 'bajamar',  local: '20:00' },
          ] },
        ],
      },
    },
  },
};

const ESP = [
  { id: 'a', grupo: 'limicolas', zonas: ['odiel'],            tamano: 'pequeno', marea: 'bajamar',
    meses: [0,0,0,1,1,1,0,0,0,0,0,0] },
  { id: 'b', grupo: 'anatidas',  zonas: ['odiel','piedras'],  tamano: 'mediano', marea: 'indiferente',
    meses: [1,1,1,1,1,1,1,1,1,1,1,1] },
  { id: 'c', grupo: 'anatidas',  zonas: ['piedras'],          tamano: 'grande',  marea: 'pleamar',
    meses: [1,1,1,1,1,1,1,1,1,1,1,1] },
  // Sin fenología: sus doce unos significan «no se sabe», no «todo el año».
  { id: 'z', grupo: 'colimbos',  zonas: ['odiel','piedras'],  tamano: 'mediano', marea: 'indiferente',
    meses: [1,1,1,1,1,1,1,1,1,1,1,1], notaFenologia: 'sin datos suficientes' },
];

/* --- estacionDe ----------------------------------------------------------- */

test('estacionDe: sin datos de mareas devuelve null en vez de reventar', () => {
  // El estado arranca con `mareas: null` y se rellena por fetch. Entre una
  // cosa y otra la app se pinta. Si esto tira, la app se queda en blanco.
  assert.strictEqual(L.estacionDe({ zonas: ESTADO.zonas, mareas: null }, 'odiel'), null);
});

test('estacionDe: zona desconocida cae en la primera zona, no en undefined', () => {
  const est = L.estacionDe(ESTADO, 'no-existe');
  assert.strictEqual(est.nombre, 'Huelva');
});

test('estacionDe: zona sin estacionMarea usa huelva-5 por defecto', () => {
  assert.strictEqual(L.estacionDe(ESTADO, 'sinest').nombre, 'Huelva');
});

/* --- estacionDeclarada ---------------------------------------------------- */

/* Ojo con la diferencia respecto a `estacionDe`, que NO es un descuido y por eso
   son dos funciones y no una: `estacionDe` contesta «qué mareógrafo uso para
   calcular la marea de esta zona», y ahí un valor por defecto es lo correcto.
   `estacionDeclarada` contesta «qué mareógrafo dice esta zona que tiene», y ahí
   inventarse Huelva sería escribir en la ficha un dato que el JSON no da. Es la
   misma familia de mentira que las doce unidades de las especies sin fenología. */

test('estacionDeclarada: la zona que declara una estación, la devuelve', () => {
  const z = ESTADO.zonas.find(x => x.id === 'odiel');
  assert.strictEqual(L.estacionDeclarada(ESTADO, z).nombre, 'Huelva');
});

test('estacionDeclarada: la zona SIN estación devuelve null, no huelva-5', () => {
  const z = ESTADO.zonas.find(x => x.id === 'sinest');
  assert.strictEqual(L.estacionDeclarada(ESTADO, z), null);
});

test('estacionDeclarada: y estacionDe, para esa misma zona, SÍ devuelve huelva-5', () => {
  // La ficha de zona dirá «no aplica» y el cálculo de mareas seguirá usando
  // Huelva. Las dos cosas a la vez, que es justo lo que se quiere.
  const z = ESTADO.zonas.find(x => x.id === 'sinest');
  assert.strictEqual(L.estacionDeclarada(ESTADO, z), null);
  assert.strictEqual(L.estacionDe(ESTADO, 'sinest').nombre, 'Huelva');
});

test('estacionDeclarada: sin datos de mareas devuelve null', () => {
  const z = ESTADO.zonas.find(x => x.id === 'odiel');
  assert.strictEqual(L.estacionDeclarada({ ...ESTADO, mareas: null }, z), null);
});

test('estacionDeclarada: una estación que no existe devuelve null, no undefined', () => {
  // `estaciones['fantasma']` es undefined, y `undefined` colado en la ficha
  // imprime «código undefined». null al menos cae en el «no aplica».
  assert.strictEqual(L.estacionDeclarada(ESTADO, { id: 'x', estacionMarea: 'fantasma' }), null);
});

test('estacionDeclarada: sin zona devuelve null y no revienta', () => {
  assert.strictEqual(L.estacionDeclarada(ESTADO, null), null);
});

/* --- diaMarea ------------------------------------------------------------- */

test('diaMarea: sin desfase deja las horas como vienen', () => {
  const d = L.diaMarea(ESTADO, '2026-08-28', 'odiel');
  assert.deepStrictEqual(d.eventos.map(e => e.local), ['06:10', '12:30', '20:00']);
  assert.strictEqual(d.desfase, 0);
});

test('diaMarea: el desfase de la zona se suma a la hora mostrada', () => {
  const d = L.diaMarea(ESTADO, '2026-08-28', 'piedras');   // +300 min = +5 h
  assert.strictEqual(d.eventos[0].local, '11:10');
  assert.strictEqual(d.eventos[0].min, 11 * 60 + 10);
});

test('diaMarea: un desfase que cruza medianoche da la vuelta, no las 25:00', () => {
  // 20:00 + 5 h = 01:00 del día siguiente. Sin el módulo saldría «25:00»,
  // que además ordenaría mal la lista de eventos.
  const d = L.diaMarea(ESTADO, '2026-08-28', 'piedras');
  assert.strictEqual(d.eventos[2].local, '01:00');
  assert.strictEqual(d.eventos[2].min, 60);
});

test('diaMarea: fecha sin predicción devuelve null (predicción caducada)', () => {
  assert.strictEqual(L.diaMarea(ESTADO, '2027-01-01', 'odiel'), null);
});

/* --- proximaMarea --------------------------------------------------------- */

test('proximaMarea: elige el primer evento que aún no ha pasado y cuánto falta', () => {
  const p = L.proximaMarea(ESTADO, 'odiel', { fecha: '2026-08-28', hora: '10:00' });
  assert.strictEqual(p.tipo, 'pleamar');
  assert.strictEqual(p.faltan, 150);          // 12:30 - 10:00
  assert.notStrictEqual(p.pasada, true);
});

test('proximaMarea: si ya han pasado todas devuelve la última marcada como pasada', () => {
  const p = L.proximaMarea(ESTADO, 'odiel', { fecha: '2026-08-28', hora: '23:30' });
  assert.strictEqual(p.pasada, true);
  assert.strictEqual(p.faltan, null);
  assert.strictEqual(p.local, '20:00');
});

test('proximaMarea: sin día de predicción devuelve null', () => {
  assert.strictEqual(L.proximaMarea(ESTADO, 'odiel', { fecha: '2027-01-01', hora: '10:00' }), null);
});

/* --- esperables ----------------------------------------------------------- */

test('esperables: las especies sin fenología nunca entran', () => {
  // La trampa por la que se quitó el gráfico: doce unos no son «todo el año».
  const r = L.esperables(ESP, 4, null, null);
  assert.ok(!r.some(e => e.id === 'z'), 'la especie sin fenología se ha colado');
});

test('esperables: un mes en cero excluye la especie', () => {
  assert.deepStrictEqual(L.esperables(ESP, 0, null, null).map(e => e.id), ['b', 'c']);
});

test('esperables: filtra por zona', () => {
  assert.deepStrictEqual(L.esperables(ESP, 4, 'odiel', null).map(e => e.id), ['a', 'b']);
});

test('esperables: «indiferente» en la especie pasa cualquier marea', () => {
  assert.deepStrictEqual(L.esperables(ESP, 4, null, 'bajamar').map(e => e.id), ['a', 'b']);
});

test('esperables: marea «indiferente» pedida no filtra nada', () => {
  assert.deepStrictEqual(L.esperables(ESP, 4, null, 'indiferente').map(e => e.id), ['a', 'b', 'c']);
});

/* --- aplicaFiltros -------------------------------------------------------- */

const VACIO = { mes: null, zona: null, marea: null, tamano: null, grupo: null };

test('aplicaFiltros: sin filtros devuelve todo, incluida la que no tiene fenología', () => {
  assert.strictEqual(L.aplicaFiltros(ESP, VACIO).length, 4);
});

test('aplicaFiltros: filtrar por mes esconde las que no tienen fenología', () => {
  const r = L.aplicaFiltros(ESP, { ...VACIO, mes: 4 });
  assert.deepStrictEqual(r.map(e => e.id), ['a', 'b', 'c']);
});

test('aplicaFiltros: mes 0 deja fuera a la que no vuela en enero', () => {
  assert.deepStrictEqual(L.aplicaFiltros(ESP, { ...VACIO, mes: 0 }).map(e => e.id), ['b', 'c']);
});

test('aplicaFiltros: combina zona y grupo', () => {
  const r = L.aplicaFiltros(ESP, { ...VACIO, zona: 'piedras', grupo: 'anatidas' });
  assert.deepStrictEqual(r.map(e => e.id), ['b', 'c']);
});

test('aplicaFiltros: «omitir» ignora ese filtro y solo ese', () => {
  // Es lo que usa la guía para poder decir «quita el filtro de zona y
  // aparecen 7». Si omitir se colara en los demás, el recuento mentiría.
  const f = { ...VACIO, zona: 'odiel', tamano: 'grande' };
  assert.deepStrictEqual(L.aplicaFiltros(ESP, f).map(e => e.id), []);
  assert.deepStrictEqual(L.aplicaFiltros(ESP, f, 'zona').map(e => e.id), ['c']);
  // Sin filtro de mes, la especie sin fenología SÍ sale: solo desaparece
  // cuando se afirma algo sobre un mes concreto. Escribí ['a','b'] aquí y el
  // test cazó mi expectativa, no el código.
  assert.deepStrictEqual(L.aplicaFiltros(ESP, f, 'tamano').map(e => e.id), ['a', 'b', 'z']);
});

test('aplicaFiltros: no muta la lista que recibe', () => {
  const copia = ESP.slice();
  L.aplicaFiltros(ESP, { ...VACIO, mes: 4 });
  assert.deepStrictEqual(ESP, copia);
});

/* --- procedencia del texto de identificación -------------------------------
   Los 60 textos de identificación los redactamos aquí; sólo una parte está
   cotejada contra la guía publicada de la Autoridad Portuaria. La ficha tiene
   que decir cuál es cuál, igual que ya hace con la fenología, porque si no un
   párrafo escrito de memoria se lee con la misma autoridad que uno contrastado.
   Es una función pura de un objeto a una cadena: aquí se prueba, no en el DOM. */

test('una ficha cotejada sin matices lo dice y nombra la fuente', () => {
  const l = L.procedenciaIdent({ fuenteIdentificacion: 'guia-seo' });
  assert.match(l, /Cotejada con la guía de la ría de Huelva/);
  assert.match(l, /Autoridad Portuaria/);
});

test('una ficha cotejada con matiz antepone la fuente y añade el matiz', () => {
  const l = L.procedenciaIdent({ fuenteIdentificacion: 'guia-seo',
                                 notaIdentificacion: 'Del PDF viene el antifaz negro.' });
  assert.match(l, /^Cotejada con la guía de la ría de Huelva\./);
  assert.match(l, /antifaz negro/);
  // La coletilla larga de la fuente sobra cuando hay matiz: la línea ya es densa.
  assert.doesNotMatch(l, /Autoridad Portuaria/);
});

test('una ficha cotejada con otra fuente nombra ESA fuente y no la guía de la ría', () => {
  // t35 (30-12-2026): la guía de la ría no describe el plumaje de 11 especies.
  // Decir que se cotejaron con ella sería falso; decir «sin cotejar», también.
  const casos = { 'seo-web': /guía de aves de SEO\/BirdLife/, 'eidos': /EIDOS/, 'mncn': /MNCN/ };
  for (const [fuente, nombre] of Object.entries(casos)) {
    const l = L.procedenciaIdent({ fuenteIdentificacion: fuente, notaIdentificacion: 'Un matiz.' });
    assert.match(l, /^Cotejada con /);
    assert.match(l, nombre);
    assert.match(l, /Un matiz\.$/);
    assert.doesNotMatch(l, /ría de Huelva|sin cotejar/);
  }
});

test('una fuente con nombre de propiedad heredada no cuela como cotejada', () => {
  assert.match(L.procedenciaIdent({ fuenteIdentificacion: 'constructor' }), /sin cotejar/);
});

test('una ficha propia NO dice que esté cotejada', () => {
  const l = L.procedenciaIdent({ fuenteIdentificacion: 'propia',
                                 notaIdentificacion: 'El PDF no describe el ave.' });
  assert.match(l, /Redacción propia, sin cotejar/);
  assert.doesNotMatch(l, /Cotejada/);
  assert.match(l, /no describe el ave/);
});

test('una ficha propia sin nota no deja un espacio colgando', () => {
  const l = L.procedenciaIdent({ fuenteIdentificacion: 'propia' });
  assert.strictEqual(l, l.trim());
  assert.doesNotMatch(l, /undefined|null/);
});

test('sin procedencia declarada no se inventa un respaldo', () => {
  // El validador lo impide en los datos, pero si alguna vez se cuela, el fallo
  // seguro es callar, nunca afirmar que está cotejada.
  for (const e of [{}, { fuenteIdentificacion: '' }, { fuenteIdentificacion: 'otra-cosa' }]) {
    assert.doesNotMatch(L.procedenciaIdent(e), /Cotejada/);
  }
});

/* --- fotos ------------------------------------------------------------------
   Criterio t39.1 (29-09-2026): CC0, dominio público, CC BY y CC BY-SA, con
   autor y licencia visibles bajo la foto y enlace a la página del archivo en
   Commons. CC BY y CC BY-SA obligan a atribuir; una foto que se enseña sin
   decir de quién es incumple la licencia con la que se descargó.
   El fallo seguro es el placeholder, nunca una foto a medias. */

const FOTO = {
  estado: 'lista', archivo: 'ciconia-ciconia.webp', autor: 'Carlos Delgado',
  licencia: 'CC BY-SA 3.0', licenciaUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
  paginaArchivo: 'https://commons.wikimedia.org/wiki/File:Ciconia_ciconia_-_01.jpg',
  modificada: true, revisada: '2026-09-29',
};

test('una foto pendiente no se muestra y no tiene crédito', () => {
  assert.strictEqual(L.fotoMostrable({ estado: 'pendiente', archivo: null }), false);
  assert.strictEqual(L.creditoFoto({ estado: 'pendiente', archivo: null }), null);
});

test('sin foto declarada tampoco rompe', () => {
  assert.strictEqual(L.fotoMostrable(undefined), false);
  assert.strictEqual(L.creditoFoto(undefined), null);
});

test('una foto completa se muestra con autor, licencia y enlace a Commons', () => {
  assert.strictEqual(L.fotoMostrable(FOTO), true);
  const c = L.creditoFoto(FOTO);
  assert.strictEqual(c.texto, 'Foto: Carlos Delgado · CC BY-SA 3.0');
  assert.strictEqual(c.enlace, FOTO.paginaArchivo);
  assert.strictEqual(c.licenciaUrl, FOTO.licenciaUrl);
});

test('una foto recortada o redimensionada lo dice', () => {
  assert.match(L.creditoFoto(FOTO).nota, /redimensionada/i);
  assert.strictEqual(L.creditoFoto(Object.assign({}, FOTO, { modificada: false })).nota, '');
});

test('una foto lista sin autor NO se muestra: incumpliría la licencia', () => {
  assert.strictEqual(L.fotoMostrable(Object.assign({}, FOTO, { autor: '' })), false);
  assert.strictEqual(L.fotoMostrable(Object.assign({}, FOTO, { autor: null })), false);
});

test('una foto lista sin licencia, sin archivo o sin enlace a Commons NO se muestra', () => {
  assert.strictEqual(L.fotoMostrable(Object.assign({}, FOTO, { licencia: '' })), false);
  assert.strictEqual(L.fotoMostrable(Object.assign({}, FOTO, { archivo: null })), false);
  assert.strictEqual(L.fotoMostrable(Object.assign({}, FOTO, { paginaArchivo: '' })), false);
});

test('el estado manda: con todos los campos pero pendiente, no se muestra', () => {
  assert.strictEqual(L.fotoMostrable(Object.assign({}, FOTO, { estado: 'pendiente' })), false);
});

/* --- hoja de salida en papel (t41) -----------------------------------------
   28 filas en un A4 y unas 50 especies esperables cada mes en el Odiel: hay
   que elegir. Van las más probables, siempre quedan filas en blanco para lo
   que nadie esperaba, y lo que no cabe se dice, no se calla. */

const ave = (id, estado, extra = {}) =>
  ({ id, meses: Array(12).fill(estado), zonas: ['odiel'], marea: 'indiferente', ...extra });

test('hojaSalida imprime las más probables y conserva el orden de la guía', () => {
  const esp = [ave('a', 1), ave('b', 2), ave('c', 1), ave('d', 3)];
  const h = L.hojaSalida(esp, 0, 'odiel', { filas: 4, libres: 1 });
  assert.deepStrictEqual(h.impresas.map(e => e.id), ['a', 'b', 'd']);
  assert.deepStrictEqual(h.resto.map(e => e.id), ['c']);
  assert.strictEqual(h.blancas, 1);
});

test('hojaSalida no pone la cría por delante de la máxima probabilidad', () => {
  // El 3 dice «cría», no «más abundante que un 2».
  const h = L.hojaSalida([ave('max', 2), ave('cria', 3)], 0, 'odiel', { filas: 2, libres: 1 });
  assert.deepStrictEqual(h.impresas.map(e => e.id), ['max']);
});

test('hojaSalida deja sitio a las acuáticas cuando se le dice qué grupo cede', () => {
  // En enero, petirrojo y urraca (2) echaban del Odiel a flamenco y espátula (1).
  const esp = [ave('flamenco', 1, { grupo: 'flamencos' }), ave('aguja', 2, { grupo: 'limicolas' }),
               ave('petirrojo', 2, { grupo: 'aves-terrestres' })];
  const con = cede => L.hojaSalida(esp, 0, 'odiel', { filas: 3, libres: 1, cede }).impresas.map(e => e.id);
  assert.deepStrictEqual(con('aves-terrestres'), ['flamenco', 'aguja']);
  assert.deepStrictEqual(con(null), ['aguja', 'petirrojo']);
});

test('hojaSalida rellena con filas en blanco cuando hay pocas especies', () => {
  const h = L.hojaSalida([ave('a', 1)], 0, 'odiel');
  assert.strictEqual(h.impresas.length + h.blancas, 28);
  assert.deepStrictEqual(h.resto, []);
});

test('hojaSalida no imprime especies sin fenología, ausentes ni de otra zona', () => {
  const esp = [ave('sin', 1, { notaFenologia: 'x' }), ave('fuera', 0), ave('lejos', 2, { zonas: ['sierra'] })];
  const h = L.hojaSalida(esp, 0, 'odiel');
  assert.deepStrictEqual([h.impresas, h.resto, h.blancas], [[], [], 28]);
});

const conMareas = desfase => ({
  zonas: [{ id: 'z', estacionMarea: 'huelva-5', desfaseMinutos: desfase }, { id: 'sierra', estacionMarea: null }],
  mareas: { estaciones: { 'huelva-5': { dias: [{ fecha: '2026-12-31', eventos: [
    { tipo: 'bajamar', local: '03:10', altura: 0.62 }, { tipo: 'pleamar', local: '09:20', altura: 3.1 }] }] } } },
});

test('mareaHoja escribe las mareas del día, con el desfase de la zona y diciéndolo', () => {
  assert.strictEqual(L.mareaHoja(conMareas(0), '2026-12-31', 'z'), 'Baja 03:10 (0,6 m) · Plea 09:20 (3,1 m)');
  assert.strictEqual(L.mareaHoja(conMareas(25), '2026-12-31', 'z'),
    'Baja 03:35 (0,6 m) · Plea 09:45 (3,1 m) · desfase estimado +25 min');
});

test('mareaHoja calla si el día no está en la predicción o la zona no tiene marea', () => {
  assert.strictEqual(L.mareaHoja(conMareas(0), '2027-03-01', 'z'), '');
  // diaMarea caería en Huelva: una marea impresa para la Sierra sería inventada.
  assert.strictEqual(L.mareaHoja(conMareas(0), '2026-12-31', 'sierra'), '');
});

test('mareaHoja no imprime como de hoy una marea que el desfase pasa a mañana', () => {
  const e = conMareas(60);
  e.mareas.estaciones['huelva-5'].dias[0].eventos = [
    { tipo: 'pleamar', local: '17:30', altura: 3 }, { tipo: 'bajamar', local: '23:40', altura: 1 }];
  assert.strictEqual(L.mareaHoja(e, '2026-12-31', 'z'), 'Plea 18:30 (3,0 m) · desfase estimado +60 min');
});

/* --- calendario por zona (t61) ---------------------------------------------
   Los meses del Odiel no valen en toda la provincia: el petirrojo falta en la
   marisma en verano y en la Sierra está todo el año. */

const PETI = ave('peti', 0, { zonas: ['odiel', 'sierra', 'andevalo'], grupo: 'g', tamano: 'pequeno',
  mesesPorZona: { sierra: Array(12).fill(1) } });

test('estadoMes usa el calendario de la zona y, si no lo hay, el general', () => {
  assert.strictEqual(L.estadoMes(PETI, 5, 'sierra'), 1);
  assert.strictEqual(L.estadoMes(PETI, 5, 'andevalo'), 0);
  assert.strictEqual(L.estadoMes(PETI, 5), 0);
  assert.strictEqual(L.estadoMes(ave('x', 2), 5, 'sierra'), 2);
});

test('esperables y la hoja dan el ave donde está ese mes, no donde falta', () => {
  assert.deepStrictEqual(L.esperables([PETI], 5, 'sierra').map(e => e.id), ['peti']);
  assert.deepStrictEqual(L.esperables([PETI], 5, 'odiel'), []);
  assert.strictEqual(L.hojaSalida([PETI], 5, 'sierra').impresas.length, 1);
});

test('hojaSalida ordena con la probabilidad de la zona, no con la del Odiel', () => {
  const local = ave('local', 1, { zonas: ['sierra'], mesesPorZona: { sierra: Array(12).fill(2) } });
  const h = L.hojaSalida([ave('otra', 1, { zonas: ['sierra'] }), local], 0, 'sierra', { filas: 2, libres: 1 });
  assert.deepStrictEqual(h.impresas.map(e => e.id), ['local']);
});

test('aplicaFiltros mira el mes en la zona filtrada, y en la general si se omite la zona', () => {
  const f = { ...VACIO, mes: 5, zona: 'sierra' };
  assert.strictEqual(L.aplicaFiltros([PETI], f).length, 1);
  assert.strictEqual(L.aplicaFiltros([PETI], { ...f, zona: 'odiel' }).length, 0);
  assert.strictEqual(L.aplicaFiltros([PETI], f, 'zona').length, 0);
});

test('calendario: un ajuste por zona no se presenta como verificado ni como del Odiel', () => {
  const esp = { ...PETI, confianza: 'verificado' };
  const sierra = L.calendario(esp, 'sierra', 'Sierra');
  assert.deepStrictEqual(sierra.meses, Array(12).fill(1));
  assert.strictEqual(sierra.verificado, false);
  assert.match(sierra.fuente, /Sierra.*eBird/);
  const otra = L.calendario(esp, 'andevalo', 'El Andévalo');
  assert.strictEqual(otra.verificado, true);
  assert.match(otra.fuente, /plan de la guía.*calendario del Odiel/);
  assert.doesNotMatch(L.calendario(esp, 'odiel', 'Marismas del Odiel').fuente, /calendario del Odiel/);
});

test('calendario: sin fenología sigue diciendo que no se sabe', () => {
  const c = L.calendario(ave('m', 1, { notaFenologia: 'No sale en ningún punto.' }), 'sierra', 'Sierra');
  assert.strictEqual(c.fuente, 'No sale en ningún punto.');
  assert.strictEqual(c.verificado, false);
});

/* --- nombres del mapa (t57) ------------------------------------------------
   MapLibre dibuja las letras con la fuente del sistema si el estilo no lleva
   `glyphs`: cero KB y funciona sin red. Aquí se fija qué se rotula y cuándo. */

const TINTAS = { agua: '#00f', texto: '#222', paraje: '#030', halo: '#fff' };
const rotulo = id => L.rotulosMapa(TINTAS).find(c => c.id === id);

test('rotulosMapa: todas son capas de texto con nombre, fuente del sistema y halo', () => {
  const capas = L.rotulosMapa(TINTAS);
  assert.ok(capas.length >= 4);
  capas.forEach(c => {
    assert.strictEqual(c.type, 'symbol');
    assert.strictEqual(c.source, 'basemap');
    assert.deepStrictEqual(c.layout['text-field'], ['get', 'name']);
    assert.strictEqual(c.layout['text-font'].at(-1), 'system-ui');
    assert.strictEqual(c.paint['text-halo-color'], '#fff');
  });
});

test('rotulosMapa: nada de comercios, polígonos ni campings', () => {
  const kinds = JSON.stringify(L.rotulosMapa(TINTAS).map(c => c.filter));
  ['industrial', 'camp_site', 'mall', 'golf_course', 'administrative', 'neighbourhood']
    .forEach(k => assert.ok(!kinds.includes(`"${k}"`), `se rotula ${k}`));
  assert.match(kinds, /"wetland"/);
});

test('rotulosMapa: arroyos y topónimos menores solo de cerca', () => {
  assert.ok(rotulo('rotulo-rio').minzoom <= 10);
  assert.ok(rotulo('rotulo-arroyo').minzoom >= 13);
  assert.ok(rotulo('rotulo-toponimo').minzoom >= 14);
});

test('rotulosMapa: los pueblos van los últimos, que es quien gana si no caben', () => {
  assert.strictEqual(L.rotulosMapa(TINTAS).at(-1).id, 'rotulo-pueblo');
});
