"use strict";
/* Aves del Odiel — lógica pura.
 *
 * Aquí solo entra código que se puede contestar con datos de entrada y nada
 * más: mareas, fenología, filtros y qué nombres lleva el mapa. Ni un selector, ni una pintura, ni un
 * acceso al almacenamiento del navegador. Esa es toda la regla, y es
 * comprobable con un grep — lo hace el `check` de p1 en FEATURES.json.
 *
 * Por qué está separado: estas cuatro cosas son lo único de la app con valor
 * propio, y vivían entre pintarHoy() y abrirFicha(). Mientras estuvieron ahí,
 * probarlas exigía montar un DOM falso o duplicar la lógica en el test. Las
 * dos salidas son peores que no probar nada, porque dan confianza sin darla.
 *
 * Se carga como script clásico antes de app.js (por eso `var` y un solo
 * nombre global) y como módulo CommonJS en los tests. Nada de imports: el
 * sitio se sirve con CSP `script-src 'self'` y sin empaquetador.
 */

var Logica = (function () {

  /* --- utilidades ------------------------------------------------------- */

  const dosD = n => String(n).padStart(2, '0');

  /** '06:10' -> 370. Minutos desde medianoche. */
  const minutos = hhmm => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };

  const zonaId = (zonas, id) => (zonas || []).find(z => z.id === id);

  /* `meses` es el calendario del Odiel. En el interior y en Doñana algunas
     aves están en meses en que allí faltan, y al revés: ésas llevan su matriz
     en `mesesPorZona` (t61). Sin matriz propia, o sin zona, vale la general. */
  const mesesPropios = (esp, zid) => (esp.mesesPorZona && esp.mesesPorZona[zid]) || null;
  const mesesDe = (esp, zid) => mesesPropios(esp, zid) || esp.meses;
  const estadoMes = (esp, mes, zid = null) => mesesDe(esp, zid)[mes] ?? 0;

  /* Una especie sin fenología tiene doce unos en `meses`, y eso NO significa
     «está todo el año»: significa «no se sabe». Colarla en una afirmación
     sobre un mes concreto es inventarse el dato. Por esto se quitó el gráfico
     de las fichas sin fenología, y por lo mismo se filtra aquí. */
  const sinFenologia = esp => !!esp.notaFenologia;

  /** Lo que pinta la ficha: los meses de la zona, si son dato verificado y de
   *  dónde salen. La matriz por zona sólo corrige presencia y ausencia con
   *  eBird, así que nunca se da por verificada aunque la general lo esté. Y
   *  cuando se enseña la del Odiel en otra zona, se dice. */
  function calendario(esp, zid, nombreZona) {
    const verificado = esp.confianza === 'verificado';
    if (sinFenologia(esp)) return { meses: esp.meses, verificado, fuente: esp.notaFenologia };
    const propios = mesesPropios(esp, zid);
    if (propios) {
      return { meses: propios, verificado: false,
        fuente: `Calendario de ${nombreZona}: presencia según los registros de eBird en GBIF `
              + '(2010-2026); la máxima y la cría son las del Odiel. Es una estimación.' };
    }
    const fuente = verificado ? 'Matriz transcrita del plan de la guía.'
      : (esp.fuenteFenologia || 'Presencia genérica, sin datos.');
    const prestado = zid && zid !== 'odiel' ? ` En ${nombreZona} se usa el calendario del Odiel.` : '';
    return { meses: esp.meses, verificado, fuente: fuente + prestado };
  }

  /* --- mareas ----------------------------------------------------------- */

  /** Estación de mareógrafo que le toca a una zona. `null` si aún no han
   *  llegado los datos de mareas: el estado arranca vacío y se rellena por
   *  fetch, y entre medias la app ya se está pintando. */
  function estacionDe(estado, zid) {
    const z = zonaId(estado.zonas, zid) || (estado.zonas || [])[0];
    const eid = (z && z.estacionMarea) || 'huelva-5';
    return estado.mareas && estado.mareas.estaciones
      ? (estado.mareas.estaciones[eid] || null)
      : null;
  }

  /** Mareógrafo que una zona DECLARA tener, sin ningún valor por defecto.
   *  `null` si la zona no declara ninguno, si no hay datos de mareas todavía o
   *  si el código apunta a una estación que no existe.
   *
   *  No es `estacionDe` con otro nombre, y por eso son dos:
   *    · `estacionDe` responde «con qué mareógrafo calculo la marea de aquí», y
   *      ahí caer en huelva-5 es lo correcto: hay que dar una hora.
   *    · `estacionDeclarada` responde «qué dice el JSON que tiene esta zona», y
   *      ahí inventarse Huelva es escribir en la ficha un dato que nadie ha
   *      dado. Misma familia que las doce unidades de las especies sin
   *      fenología: rellenar un hueco es peor que dejarlo.
   */
  function estacionDeclarada(estado, zona) {
    if (!zona || !zona.estacionMarea) return null;
    if (!estado.mareas || !estado.mareas.estaciones) return null;
    return estado.mareas.estaciones[zona.estacionMarea] || null;
  }

  /** Predicción de un día para una zona, con el desfase de la zona respecto
   *  al mareógrafo ya aplicado. `null` si esa fecha no está en la predicción
   *  descargada, que es lo que pasa cuando caduca. */
  function diaMarea(estado, fecha, zid) {
    const est = estacionDe(estado, zid);
    if (!est) return null;
    const d = est.dias.find(x => x.fecha === fecha);
    if (!d) return null;
    const z = zonaId(estado.zonas, zid);
    const desfase = (z && typeof z.desfaseMinutos === 'number') ? z.desfaseMinutos : 0;
    return {
      ...d,
      estacion: est,
      desfase,
      eventos: d.eventos.map(e => {
        // El módulo 1440 no es cosmético: con +5 h, una bajamar de 20:00 es
        // la 01:00, no «las 25:00». Sin dar la vuelta, además de escribir una
        // hora que no existe, la lista se ordenaría mal.
        const m = (minutos(e.local) + desfase + 1440) % 1440;
        return { ...e, local: `${dosD(Math.floor(m / 60))}:${dosD(m % 60)}`, min: m };
      }),
    };
  }

  /** Días de predicción que quedan por delante. Menos de 1 = caducada. */
  function diasRestantes(estado, zid, hoy) {
    const est = estacionDe(estado, zid);
    if (!est || !est.dias.length) return -1;
    return est.dias.filter(d => d.fecha >= hoy).length;
  }

  /** Siguiente evento de marea a partir de un instante dado. Si ya han pasado
   *  todos, devuelve el último con `pasada: true` — mostrar «la próxima es a
   *  las 06:10» a las 23:30 sería mentir por omisión del día. */
  function proximaMarea(estado, zid, ahora) {
    const d = diaMarea(estado, ahora.fecha, zid);
    if (!d) return null;
    const m = minutos(ahora.hora);
    const sig = d.eventos.find(e => e.min >= m);
    return sig
      ? { ...sig, faltan: sig.min - m, dia: d }
      : { ...d.eventos[d.eventos.length - 1], faltan: null, dia: d, pasada: true };
  }

  /* --- probabilidad ----------------------------------------------------- */

  /** Especies razonablemente esperables en un mes, zona y estado de marea. */
  function esperables(especies, mes, zid, marea) {
    return (especies || []).filter(e => {
      if (sinFenologia(e)) return false;
      if (estadoMes(e, mes, zid) < 1) return false;
      if (zid && !e.zonas.includes(zid)) return false;
      if (marea && marea !== 'indiferente' && e.marea !== 'indiferente' && e.marea !== marea) return false;
      return true;
    });
  }

  /* --- hoja de salida en papel (t41) ------------------------------------- */

  /** Qué va impreso en las filas de la hoja de un mes y una zona.
   *
   *  En el Odiel hay unas 50 esperables al mes y en el A4 caben 28 filas, así
   *  que se eligen las más probables. `libres` reserva filas en blanco: lo que
   *  más interesa anotar es justo lo que no estaba previsto. Lo que no cabe
   *  sale en `resto` para que la hoja lo diga en vez de callarlo.
   *
   *  Máxima (2) y cría (3) pesan igual: el 3 dice qué está haciendo el ave, no
   *  que haya más. `cede` es un grupo que sólo entra si sobra sitio: en la
   *  marisma, las aves terrestres, que si no echan al flamenco al dorso.
   *  Se imprimen en el orden de la guía, que es como se buscan con los
   *  prismáticos en la otra mano. */
  function hojaSalida(especies, mes, zid, { filas = 28, libres = 3, cede = null } = {}) {
    const lista = esperables(especies, mes, zid);
    const peso = e => (cede && e.grupo === cede ? 0 : Math.min(estadoMes(e, mes, zid), 2));
    const van = new Set(lista.slice().sort((a, b) => peso(b) - peso(a)).slice(0, filas - libres));
    return {
      impresas: lista.filter(e => van.has(e)),
      resto: lista.filter(e => !van.has(e)),
      blancas: filas - van.size,
    };
  }

  /** Las mareas de un día en una línea, para la cabecera de la hoja. Cadena
   *  vacía si no hay dato: en papel eso es una raya para escribir a mano.
   *  Pregunta por la estación DECLARADA: `diaMarea` cae en Huelva, y una marea
   *  impresa en la hoja de la Sierra sería inventada. */
  function mareaHoja(estado, fecha, zid) {
    if (!estacionDeclarada(estado, zonaId(estado.zonas, zid))) return '';
    const d = diaMarea(estado, fecha, zid);
    if (!d) return '';
    // Con desfase, la última marea puede caer ya en el día siguiente.
    const eventos = d.eventos.filter(e => e.min >= d.desfase).map(e =>
      `${e.tipo === 'bajamar' ? 'Baja' : 'Plea'} ${e.local} (${e.altura.toFixed(1).replace('.', ',')} m)`);
    if (d.desfase) eventos.push(`desfase estimado +${d.desfase} min`);
    return eventos.join(' · ');
  }

  /* --- filtros de la guía ------------------------------------------------ */

  /** Aplica los filtros de la guía. `omitir` salta UNO de ellos, y solo uno:
   *  es lo que permite decir «quita el filtro de zona y aparecen 7» con un
   *  número que de verdad sale de contar. */
  function aplicaFiltros(especies, filtros, omitir = null) {
    const f = filtros || {};
    const zid = omitir === 'zona' ? null : f.zona;   // sin zona, el mes se mira en la matriz general
    return (especies || []).filter(e => {
      if (f.mes !== null && f.mes !== undefined && omitir !== 'mes'
          && (sinFenologia(e) || estadoMes(e, f.mes, zid) < 1)) return false;
      if (f.zona && omitir !== 'zona' && !e.zonas.includes(f.zona)) return false;
      if (f.marea && omitir !== 'marea' && f.marea !== 'indiferente'
          && e.marea !== 'indiferente' && e.marea !== f.marea) return false;
      if (f.tamano && omitir !== 'tamano' && e.tamano !== f.tamano) return false;
      if (f.grupo && omitir !== 'grupo' && e.grupo !== f.grupo) return false;
      return true;
    });
  }

  /* Procedencia del texto de identificación de una ficha.

     Los 60 textos se redactaron aquí. 49 se cotejaron con la guía de la ría
     (18-09-2026) y los otros 11, que esa guía no describe, con otra fuente
     publicada (t35, 30-12-2026). La línea dice cuál en cada caso: atribuirlos
     todos a la misma guía sería inventarse un respaldo.

     El caso por defecto calla en vez de afirmar: una ficha sin procedencia
     declarada NUNCA sale como cotejada. El validador lo impide en los datos,
     pero el fallo seguro también tiene que estar aquí. */
  var FUENTE_LARGA = 'Cotejada con la guía de la ría de Huelva '
                   + '(Autoridad Portuaria · SEO/BirdLife).';
  var OTRAS_FUENTES = {
    'seo-web': 'la guía de aves de SEO/BirdLife',
    'eidos': 'la ficha de EIDOS (MITECO)',
    'mncn': 'la Enciclopedia de los Vertebrados Españoles (MNCN-CSIC)'
  };
  function procedenciaIdent(esp) {
    var nota = (esp && esp.notaIdentificacion) || '';
    if (esp && esp.fuenteIdentificacion === 'guia-seo') {
      // Con matiz se recorta la coletilla de la fuente: la línea ya es densa
      // y se lee con el sol de cara.
      return nota ? 'Cotejada con la guía de la ría de Huelva. ' + nota : FUENTE_LARGA;
    }
    if (esp && Object.prototype.hasOwnProperty.call(OTRAS_FUENTES, esp.fuenteIdentificacion)) {
      return ('Cotejada con ' + OTRAS_FUENTES[esp.fuenteIdentificacion] + '. ' + nota).trim();
    }
    return ('Redacción propia, sin cotejar. ' + nota).trim();
  }

  /* Fotos. Criterio t39.1 (29-09-2026): CC0, dominio público, CC BY y CC BY-SA.
     Las dos últimas obligan a atribuir, así que una foto sin autor, sin
     licencia o sin enlace a su página de Commons no se enseña: el fallo seguro
     es el placeholder, no una foto a medias. El validador lo impide en los
     datos; esto es la segunda barrera, la que actúa si algo se cuela. */
  function fotoMostrable(foto) {
    return !!(foto && foto.estado === 'lista' && foto.archivo
              && foto.autor && foto.licencia && foto.paginaArchivo);
  }

  function creditoFoto(foto) {
    if (!fotoMostrable(foto)) return null;
    return {
      texto: 'Foto: ' + foto.autor + ' · ' + foto.licencia,
      enlace: foto.paginaArchivo,
      licenciaUrl: foto.licenciaUrl || '',
      nota: foto.modificada ? 'Recortada y redimensionada.' : '',
    };
  }

  /* --- nombres del mapa (t57) --------------------------------------------- */

  /** Capas de texto del basemap: ríos y caños, parajes y pueblos.
   *
   *  Van sin `glyphs` a propósito: MapLibre dibuja entonces cada letra con la
   *  fuente del sistema, así que los nombres no pesan nada y salen sin red. El
   *  primer nombre de la pila («Italic», «Semibold») no es una fuente: es como
   *  MapLibre deduce el estilo, y el navegador se lo salta hasta `system-ui`.
   *
   *  Se rotula lo que orienta a quien mira aves. Los polígonos, campings y
   *  comercios que también trae el fichero son ruido aquí. */
  function rotulosMapa({ agua, texto, paraje, halo }) {
    const es = (campo, ...valores) => ['in', ['get', campo], ['literal', valores]];
    const capa = (id, capaFuente, minzoom, filter, color, tam, layout = {}) => ({
      id, type: 'symbol', source: 'basemap', 'source-layer': capaFuente, minzoom, filter,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['system-ui'], 'text-size': tam,
                'text-max-width': 8, 'text-padding': 4, ...layout },
      paint: { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': 1.4 },
    });
    const cursiva = { 'text-font': ['Italic', 'system-ui'] };
    const linea = { ...cursiva, 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-letter-spacing': 0.04 };

    // MapLibre reparte el sitio empezando por la última capa: de menos a más
    // importante.
    return [
      capa('rotulo-toponimo', 'places', 14, es('kind_detail', 'locality', 'farm', 'isolated_dwelling'), texto, 10),
      capa('rotulo-arroyo', 'water', 13, es('kind', 'stream', 'canal'), agua, 10, linea),
      capa('rotulo-rio', 'water', 10, ['==', ['get', 'kind'], 'river'], agua,
           ['interpolate', ['linear'], ['zoom'], 10, 10, 14, 13], linea),
      capa('rotulo-playa', 'pois', 12, es('kind', 'beach', 'wood'), paraje, 10.5, cursiva),
      capa('rotulo-laguna', 'pois', 12, ['==', ['get', 'kind'], 'water'], agua, 11, cursiva),
      capa('rotulo-paraje', 'pois', 9, es('kind', 'wetland', 'nature_reserve', 'national_park'), paraje, 11.5, cursiva),
      capa('rotulo-aldea', 'places', 10, es('kind_detail', 'village', 'hamlet'), texto, 11),
      capa('rotulo-pueblo', 'places', 6, es('kind_detail', 'city', 'town'), texto,
           ['match', ['get', 'kind_detail'], 'city', 15, 12.5], { 'text-font': ['Semibold', 'system-ui'] }),
    ];
  }

  return {
    dosD, minutos, zonaId, estadoMes, calendario, sinFenologia, procedenciaIdent,
    fotoMostrable, creditoFoto,
    estacionDe, estacionDeclarada, diaMarea, diasRestantes, proximaMarea,
    esperables, aplicaFiltros, hojaSalida, mareaHoja, rotulosMapa,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Logica;
