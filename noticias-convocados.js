// Noticias de los convocados de la Mayor + el DT (Felipe, 16/12/2026: «una pestaña Noticias que se actualice N veces por día con
// links; entrar, ver, copiar el link fácil y mandarlo al grupo de WhatsApp»). Reemplaza al resumen que hacía una tarea de Claude.
// El servidor busca solo, sin IA: Bing Noticias (RSS) por cada convocado de la última lista (objeto FIFA… más reciente de
// index.html con `finales`, club actualizado con auf4_jugclub) y por el DT de esa lista. Google Noticias bloquea servidores y
// sus links no abren en el celu; Bing trae el link directo al medio.
// Criterios (los mismos que se le habían fijado a la tarea, 16/12/2026):
//  - Solo notas de las últimas 24 h según la fecha de la propia nota (se abre la nota y se lee su fecha publicada; los buscadores
//    re-fechan notas viejas). Sin fecha legible, vale la del buscador.
//  - Link directo al medio; nada de /embed/ ni páginas que ya no existen.
//  - Sin repetir: una nota vista no vuelve, y la misma historia en otro medio se suma como «también en» (manda el medio uruguayo).
//  - Rumores marcados «sin confirmar» y desmentidos marcados «descartado» (por palabras clave: X no se lee desde el servidor).
//  - Sin sitios de hinchas ni agregadores.
// Cuándo: 8h, 13h y 19h (Montevideo); en Fecha FIFA (desde 10 días antes hasta el último día), cada 3 h de 8h a 23h.
// Además, cada hora, los temas de la Selección (`TEMAS`: Selección, juveniles, AUF) con aviso al celu de lo importante (`importancia`).
// Guarda en Supabase `srv_noticias` (la app no la baja con el resto de las claves: la lee por /api/noticias).
// Si hay notas nuevas, un aviso al celular por ntfy (mismo tema que los avisos en vivo) con link a la pestaña.
'use strict';

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { parseConvocados, topic } = require('./alertas-convocados');

const KEY = 'srv_noticias';
const HORAS = [8, 13, 19];
const HORAS_FIFA = [8, 11, 14, 17, 20, 23];
const VENTANA_MS = 24 * 3600 * 1000;
const GUARDA_MS = 7 * 24 * 3600 * 1000;   // cuánto quedan las notas en la pestaña
const MAX_POR_PERSONA = 5;                 // por corrida, para que un jugador muy mediático no tape al resto
const PAUSA_BUSQUEDA = 2000, PAUSA_NOTA = 400;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

// Cómo los nombra la prensa, cuando no es el nombre de la ficha (todas las variantes se buscan y alcanzan para reconocerlo)
const ALIAS = {
  'Giorgian De Arrascaeta': ['De Arrascaeta', 'Arrascaeta'],
  'José María Giménez': ['José María Giménez', 'Josema Giménez'],
  'Maximiliano Araújo': ['Maximiliano Araújo', 'Maxi Araújo'],
  'Federico Valverde': ['Federico Valverde', 'Fede Valverde'],
  'Nicolás De La Cruz': ['Nicolás de la Cruz', 'Nico de la Cruz'],
  'Mathías Olivera': ['Mathías Olivera', 'Matías Olivera'],
  'Cristopher Fiermarín': ['Cristopher Fiermarín', 'Fiermarín'],
  'Ignacio de Arruabarrena': ['Ignacio de Arruabarrena', 'Ignacio Arruabarrena', 'Nacho de Arruabarrena'],
};
// Homónimos conocidos (Felipe, 16/12/2026: «estás mezclando al DT de Boca con nuestro golero»): si la nota nombra a esto, no es él
const HOMONIMOS = {
  'Ignacio de Arruabarrena': /\b(vasco|rodolfo)\b/,
};
// Además, toda nota tiene que tener contexto: el club de la app o algo de la Selección (uruguayo, celeste, golero de la Selección…)
const RE_CTX = /\b(urugua\w*|celeste|charrua\w*|seleccion uruguaya|auf|forlan)\b/;
const GENERICAS = new Set('club futbol football real deportivo atletico calcio city sport sports clube balompie union united fc cf sc cr ca ssc rc se'.split(' '));

// Sitios de hinchas, agregadores y redes (Felipe, 16/12/2026: «nada de sitios de hinchas»)
const BLOQUEO = ['soydelrojo', 'vamosriver', 'planetaboca', 'lavozdeboca', 'hinchas', 'fanatico', 'todofichajes', 'fichajes.net', 'fichajes.com',
  '90min.com', 'sportskeeda', 'onefootball', 'newsnow', 'flipboard', 'pressreader', 'bolavip', 'redgol', 'facebook.com', 'x.com', 'twitter.com',
  'instagram.com', 'tiktok.com', 'rousingthekop', 'fansided', 'thisisanfield', 'empireofthekop', 'anfieldwatch', 'sbnation', 'liverpool.com', 'madridistareal', 'managingmadrid', 'barcablaugranes', 'youtube.com', 'news.google.', 'bing.com', 'blogspot.', 'wordpress.com', 'medium.com'];
const UY_HOSTS = ['tenfield.com', 'teledoce.com', 'montevideo.com.uy'];

// Temas de la Selección más allá de los convocados (Felipe, 23/12/2026: «llamarme la atención si alguna noticia que habla de
// selección no la vi»). Se buscan cada hora; avisan al celu solo si son importantes (ver `importancia`). Suárez y Godín no van.
const TEMAS = [
  { nom: 'Selección', rol: 'sel', club: 'Selección uruguaya', vars: ['seleccion uruguaya', 'seleccion de uruguay', 'la celeste'], q: ['"selección uruguaya"', '"selección de Uruguay"'] },
  { nom: 'Juveniles', rol: 'sel', club: 'Selecciones juveniles', vars: ['sub 20', 'sub 17', 'sub 16', 'sub 15', 'sub20', 'sub17', 'sub 23', 'preolimpic'], q: ['"Uruguay sub 20" OR "sub 20 uruguaya" OR "sub-20 de Uruguay"', '"Uruguay sub 17" OR "sub 17 uruguaya" OR "Uruguay sub 15" OR "sub 16 uruguaya"'] },
  { nom: 'AUF', rol: 'sel', club: 'AUF', vars: ['auf', 'asociacion uruguaya de futbol', 'complejo celeste'], q: ['"Asociación Uruguaya de Fútbol" OR "Complejo Celeste"', 'AUF selección OR AUF calendario OR AUF fixture'], filtro: /\b(seleccion\w*|celeste|complejo|sub ?\d\d|calendario|fixture|fecha\w*|sede|amistoso|forlan)\b/ },
];
const RE_CTX_TEMA = /\b(urugua\w*|auf|charrua\w*|complejo celeste)\b/;

// ¿Hay que llamarle la atención a Felipe? 2 = grave (avisa también de madrugada), 1 = importante, 0 = queda solo en la pestaña.
const IMP = [
  { n: 2, motivo: 'Lesión', hacer: 'Confirmar con el cuerpo médico antes de responder consultas', re: /\b(lesion\w*|desgarr\w*|rotura|ruptura|ligamento\w*|operad\w*|cirugia|quirofano|se pierde|injur\w*|fractura\w*)\b/, no: /\b(ano de|balance|recuerd\w*|recordo|lament\w*|repaso|supero|superacion|historia|volvio|vuelve|regreso|recuperad\w*|alta medica)\b/, solo: ['jug', 'dt', 'sel'] },
  { n: 2, motivo: 'Polémica', hacer: 'Tenerlo a mano por si llaman de la prensa', re: /\b(polemic\w*|escandal\w*|denunci\w*|investigac\w*|racis\w*|violencia|pelea|agresion|detenid\w*|doping|indisciplina|repudio|insult\w*|apunto contra|disparo contra|critic\w*|apuntó)\b/ },
  { n: 1, motivo: 'Fecha, sede o rival', hacer: 'Revisar la app y el Calendar «Selección | Planificación»', re: /\b(cambio de fecha|cambia de fecha|nueva fecha|fechas? alternativ\w*|fechas? tentativ\w*|reprogram\w*|posterg\w*|suspend\w*|cambio de sede|cambia de sede|nueva sede|se mudara|confirm\w* rival|rival confirmado|nuevo rival|choca|superpon\w*|coincid\w*|reactivar\w*)\b/, solo: ['dt', 'sel'] },
  { n: 1, motivo: 'Convocatoria', hacer: 'Chequearla contra la lista de la app', re: /\b(convoca\w*|nomina|preseleccion\w*|lista de (convocados|reservados|jugadores))\b/, solo: ['dt', 'sel'] },
  { n: 1, motivo: 'Habló de la Selección', hacer: 'Ver si conviene compartirlo o si trae consultas', re: /\b(dijo|declar\w*|hablo|afirmo|aseguro|confes\w*|reconocio|entrevista|mensaje)\b/, ctx: /\b(seleccion|celeste|forlan|mundial|eliminatorias|convocatoria)\b/, solo: ['jug'] },
  { n: 1, motivo: 'Oportunidad de contenido', hacer: 'Posible pieza para redes', re: /\b(record\w*|historic\w*|hito|centenario|homenaje|premio|premiad\w*|elegido|galardon\w*|nominad\w*|mejor jugador)\b/ },
];
// Fechas que nombra la nota («15 de enero») → AAAA-MM-DD, la próxima vez que caen (hasta 8 meses adelante)
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function fechasEn(texto, ahora) {
  const out = new Set(), hoy = mvd(ahora).ymd;
  for (const m of norm(texto).matchAll(/\b(\d{1,2}) (?:y \d{1,2} )?de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/g)) {
    const mes = m[2] === 'setiembre' ? 9 : MESES.indexOf(m[2]) + 1, dia = +m[1]; if (dia < 1 || dia > 31) continue;
    let y = +hoy.slice(0, 4), f = `${y}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
    if (f < hoy) { y++; f = `${y}-${f.slice(5)}`; }
    if (Date.parse(f) - Date.parse(hoy) <= 240 * 864e5) out.add(f);
  }
  return [...out];
}
const CTX_SEL = /\b(seleccion|celeste|forlan|eliminatorias|convocatoria|auf)\b/;
function importancia(item) {
  if (item.rumor) return null;                       // los rumores no avisan (quedan «sin confirmar» en la pestaña)
  const t = norm(item.titulo + ' ' + item.desc);
  for (const r of IMP) {
    if (r.solo && !r.solo.includes(item.rol)) continue;
    if (!r.re.test(t) || (r.ctx && !r.ctx.test(t)) || (r.no && r.no.test(t))) continue;
    // De un convocado en su club solo avisa una lesión; lo demás, solo si la nota habla de la Selección
    if (item.rol === 'jug' && r.motivo !== 'Lesión' && !CTX_SEL.test(t)) continue;
    // La lesión tiene que ser suya: en la misma frase que su nombre (no la de un compañero que la nota menciona)
    if (item.rol === 'jug' && r.motivo === 'Lesión') {
      const ap = variantes(item.nom).map(v => norm(v).split(' ').slice(-1)[0]);
      const frases = String(item.titulo + '. ' + item.desc).split(/[.;:,!?¿¡]|\by ya que\b|\bya que\b|\bmientras\b/).map(norm);
      if (!frases.some(f => r.re.test(f) && ap.some(a => (' ' + f + ' ').includes(' ' + a + ' ')))) continue;
    }
    // Una lesión en el club no despierta a nadie de madrugada: sale a la mañana (grave solo si toca a la Selección)
    return { n: r.motivo === 'Lesión' && item.rol === 'jug' && !CTX_SEL.test(t) ? 1 : r.n, motivo: r.motivo, hacer: r.hacer };
  }
  return null;
}

const RE_RUMOR = /\b(interes\w*|lo quiere|quiere a|quieren a|podria\w*|pretend\w*|negoci\w*|sonde\w*|candidat\w*|apunta a|en la mira|rumor\w*|oferta\w*|tras los pasos|seduce|suena|lo busca|buscan a|interesse|proposta|sondagem|interest\w*|linked|offer\w*|target\w*|eyeing|bid|rumou?r\w*|consider\w*|monitor\w*|keen)\b/;
const RE_DESMENT = /\b(desmient\w*|descart\w*|no sera|no llegara|se cae|se cayo|cerro la puerta|no esta en venta|niega\w*|nego|no hay negociacion\w*|no hay oferta|sin chances)\b/;

// ── Núcleo puro ─────────────────────────────────────────────────────────────
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set('para como pero desde hasta sobre entre tras ante contra este esta estos estas todo toda todos todas otro otra cuando donde porque luego tiene tienen hace hacer fue fueron sera seran club uruguayo uruguaya uruguay seleccion celeste'.split(' '));
const tokens = s => new Set(norm(s).split(' ').filter(w => w.length >= 4 && !STOP.has(w)));
function parecido(a, b) {
  const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0;
  let i = 0; A.forEach(w => { if (B.has(w)) i++; });
  return i / (A.size + B.size - i);
}
const ent = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (a, n) => String.fromCharCode(+n)).replace(/<[^>]+>/g, '').trim();
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const esUY = u => { const h = host(u); return /\.uy$/.test(h) || UY_HOSTS.some(x => h === x || h.endsWith('.' + x)); };
const bloqueado = u => { const h = host(u); return !h || BLOQUEO.some(b => h.includes(b)); };
const claveUrl = u => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, '').toLowerCase(); } catch (e) { return String(u); } };

const temaDe = nom => TEMAS.find(x => x.nom === nom);
function variantes(nom) { const tm = temaDe(nom); return tm ? tm.vars : (ALIAS[nom] || [nom]); }
function consultas(nom) { const tm = temaDe(nom); return tm ? tm.q : [variantes(nom).map(v => `"${v}"`).join(' OR ')]; }
function consulta(nom) { return consultas(nom)[0]; }
function nombra(nom, texto) { const t = ' ' + norm(texto) + ' '; return variantes(nom).some(v => t.includes(' ' + norm(v) + (temaDe(nom) ? '' : ' '))); }
const clubTokens = club => norm(club).split(' ').filter(w => w.length >= 4 && !GENERICAS.has(w));
// ¿La nota es de verdad sobre este convocado? Lo nombra, no es un homónimo conocido y tiene contexto (su club o la Selección)
function esDeEl(p, texto) {
  if (!nombra(p.nom, texto)) return false;
  const t = norm(texto);
  if (HOMONIMOS[p.nom] && HOMONIMOS[p.nom].test(t)) return false;
  if (p.rol === 'dt') return true;
  if (p.rol === 'sel') { const tm = temaDe(p.nom); return RE_CTX_TEMA.test(t) && (!tm || !tm.filtro || tm.filtro.test(t)); }
  const w = ' ' + t + ' ';
  return RE_CTX.test(t) || clubTokens(p.club).some(c => w.includes(' ' + c + ' '));
}

// RSS de Bing Noticias → [{titulo, desc, url, medio, t, img}]
function parseBing(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1], g = tag => { const r = it.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)); return r ? r[1] : ''; };
    let link = ent(g('link')), url = link;
    const p = link.match(/[?&]url=([^&]+)/); if (p) { try { url = decodeURIComponent(p[1]); } catch (e) { url = ''; } }
    if (!/^https?:\/\//.test(url)) continue;
    const t = Date.parse(ent(g('pubDate')));
    const img = ent(g('News:Image')).replace(/^http:/, 'https:');
    out.push({ titulo: ent(g('title')), desc: ent(g('description')), url, medio: ent(g('News:Source')), t: isNaN(t) ? null : t, img: img ? img + '&w=240&h=160&c=14' : '' });
  }
  return out;
}

// Fecha publicada, imagen y url canónica de la nota misma
function leerNota(html) {
  const h = String(html || '').slice(0, 600000);
  const meta = (attr, val) => { const r = h.match(new RegExp(`<meta[^>]+${attr}=["']${val}["'][^>]*>`, 'i')); if (!r) return ''; const c = r[0].match(/content=["']([^"']+)["']/i); return c ? c[1] : ''; };
  const cands = [meta('property', 'article:published_time'), meta('itemprop', 'datePublished'), meta('name', 'publish-date'), meta('name', 'pubdate'), meta('property', 'og:published_time'), meta('name', 'date')];
  const ld = h.match(/"datePublished"\s*:\s*"([^"]+)"/); if (ld) cands.push(ld[1]);
  const tm = h.match(/<time[^>]+datetime=["']([^"']+)["']/i); if (tm) cands.push(tm[1]);
  let pub = null; for (const c of cands) { const t = Date.parse(c); if (c && !isNaN(t)) { pub = t; break; } }
  return { pub, img: ent(meta('property', 'og:image')), canon: ent(meta('property', 'og:url')), ogdesc: ent(meta('property', 'og:description') || meta('name', 'description')) };
}

const etiquetas = (titulo, desc) => { const t = norm(titulo + ' ' + desc); const descartado = RE_DESMENT.test(t); return { descartado, rumor: !descartado && RE_RUMOR.test(t) }; };

// ── Red ─────────────────────────────────────────────────────────────────────
function get(url, { max = 600000, redir = 4, timeout = 12000 } = {}) {
  return new Promise(resolve => {
    let mod; try { mod = url.startsWith('https') ? https : http; } catch (e) { return resolve({ status: 0 }); }
    const req = mod.get(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'es-UY,es;q=0.9' } }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && redir > 0) { r.resume(); let nx; try { nx = new URL(r.headers.location, url).href; } catch (e) { return resolve({ status: r.statusCode }); } return get(nx, { max, redir: redir - 1, timeout }).then(resolve); }
      let n = 0; const ch = [];
      r.on('data', c => { n += c.length; ch.push(c); if (n > max) { r.destroy(); } });
      const fin = () => resolve({ status: r.statusCode, url, body: Buffer.concat(ch).toString('utf8') });
      r.on('end', fin); r.on('close', fin);
    });
    req.on('error', () => resolve({ status: 0, url }));
    req.setTimeout(timeout, () => { req.destroy(); resolve({ status: 0, url }); });
  });
}
const pausa = ms => new Promise(r => setTimeout(r, ms));

function ntfy(titulo, texto, click, prio) {
  return new Promise(resolve => {
    const t = topic(); if (!t) return resolve(false);
    const body = Buffer.from(texto, 'utf8');
    const req = https.request({ hostname: 'ntfy.sh', path: '/' + t, method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, Title: encodeURIComponent(titulo), 'X-Tags': 'newspaper', 'X-Priority': prio || '3', Click: click } }, r => { r.resume(); resolve(r.statusCode < 300); });
    req.on('error', () => resolve(false)); req.setTimeout(15000, () => { req.destroy(); resolve(false); }); req.end(body);
  });
}

// ── Horarios ────────────────────────────────────────────────────────────────
const mvd = d => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Montevideo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(d).map(x => [x.type, x.value])); return { ymd: `${p.year}-${p.month}-${p.day}`, h: +p.hour % 24 }; };
function enFechaFifa(html, ahora) {
  const hoy = mvd(ahora).ymd;
  for (const m of String(html).matchAll(/periodoFifa:\s*\{desde:'(\d{4}-\d{2}-\d{2})',\s*hasta:'(\d{4}-\d{2}-\d{2})'\}/g)) {
    const desde = new Date(Date.parse(m[1]) - 10 * 864e5).toISOString().slice(0, 10);
    if (hoy >= desde && hoy <= m[2]) return true;
  }
  return false;
}
// Turno que toca ahora (el último horario ya pasado de hoy), o null
function turno(ahora, fifa) {
  const { ymd, h } = mvd(ahora); const hs = (fifa ? HORAS_FIFA : HORAS).filter(x => x <= h);
  return hs.length ? `${ymd} ${hs[hs.length - 1]}h` : null;
}
const horaClave = ahora => { const { ymd, h } = mvd(ahora); return `${ymd} ${h}h`; };
function proximo(ahora, fifa) {
  const { h } = mvd(ahora); const lst = fifa ? HORAS_FIFA : HORAS; const nx = lst.find(x => x > h);
  return nx != null ? `${nx}h` : `mañana ${lst[0]}h`;
}

// ── Ciclo ───────────────────────────────────────────────────────────────────
function start({ jugClub, leer, guardar, base, eventosDia }) {
  let datos = { act: null, turno: null, items: [], vistos: [], corridas: [] };
  let cargado = false, corriendo = false, ultimoManual = 0;
  const html = () => fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

  async function cargar() {
    if (cargado) return; try { const v = await leer(KEY); if (v && Array.isArray(v.items)) datos = Object.assign(datos, v); } catch (e) { console.warn('[noticias] no se pudo leer:', e.message); }
    cargado = true; limpiar();
  }
  // Lo ya guardado se vuelve a pasar por los criterios vigentes (homónimos, sitios bloqueados): así una corrección limpia también lo viejo
  function limpiar() {
    const antes = datos.items.length;
    datos.items = datos.items.filter(x => !bloqueado(x.url) && esDeEl({ nom: x.nom, club: x.club, rol: x.rol }, x.titulo + ' ' + x.desc + ' ' + (x.ctx || '')));
    // Criterios vigentes también para lo ya guardado y todavía no avisado (el choque con el Calendar se conserva)
    datos.items.forEach(x => { if (x.avisado || (x.imp && x.imp.motivo === 'Choca con el calendario')) return; const i = importancia(x); if (i) x.imp = i; else delete x.imp; });
    return antes - datos.items.length;
  }

  async function personas() {
    const h = html(); const { ev, lista } = parseConvocados(h);
    let ovr = {}; try { ovr = (await jugClub()) || {}; } catch (e) { ovr = {}; }
    const out = lista.map(c => { const o = ovr[c.nom]; return { nom: c.nom, club: (o && o !== 'Retirado') ? o : c.club, rol: 'jug' }; });
    if (ev) { const i = h.indexOf(`\nconst ${ev} = {`); const m = i >= 0 ? h.slice(i, i + 4000).match(/\n  dt: '((?:[^'\\]|\\.)+)'/) : null; if (m) out.push({ nom: m[1], club: 'DT de la Selección', rol: 'dt' }); }
    return { ev, lista: out };
  }

  async function correr(motivo, soloTemas) {
    if (corriendo) return { ok: false, error: 'ya está corriendo' };
    corriendo = true; const ini = Date.now(); let nuevas = [], errores = 0, buscadas = 0;
    try {
      await cargar();
      const ahora = new Date(), lista = (soloTemas ? [] : (await personas()).lista).concat(TEMAS);
      const vistos = new Set(datos.vistos || []);
      for (const [p, q] of lista.flatMap(p => consultas(p.nom).map(q => [p, q]))) {
        const r = await get(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=es&cc=UY&qft=${encodeURIComponent('sortbydate="1"')}`, { max: 400000 });
        await pausa(PAUSA_BUSQUEDA);
        if (r.status !== 200 || !/<rss/.test(r.body || '')) { errores++; continue; }
        buscadas++;
        const cands = parseBing(r.body).filter(n => n.t && ahora - n.t <= VENTANA_MS + 6 * 3600e3 && !bloqueado(n.url) && !/\/embed\//.test(n.url) && nombra(p.nom, n.titulo + ' ' + n.desc) && !vistos.has(claveUrl(n.url)));
        let tomadas = 0;
        for (const n of cands) {
          if (tomadas >= (p.rol === 'sel' ? 8 : MAX_POR_PERSONA)) break;
          vistos.add(claveUrl(n.url));
          const nota = await get(n.url); await pausa(PAUSA_NOTA);
          if (nota.status === 404 || nota.status === 410) continue;
          const final = nota.url || n.url; if (/\/embed\//.test(final) || bloqueado(final)) continue;
          const info = nota.status === 200 ? leerNota(nota.body) : {};
          const ctx = (info.ogdesc || '').slice(0, 500);
          if (!esDeEl(p, n.titulo + ' ' + n.desc + ' ' + ctx)) continue;
          const t = (info.pub && info.pub <= ahora.getTime() + 3600e3) ? info.pub : n.t;
          if (ahora - t > VENTANA_MS) continue;
          const url = /^https?:\/\//.test(info.canon || '') && host(info.canon) === host(final) && !/\/embed\//.test(info.canon) ? info.canon : final;
          const medio = n.medio.replace(/\s+on MSN$/i, '') || host(url);
          const item = { id: claveUrl(url), t: new Date(t).toISOString(), tAdd: ahora.toISOString(), nom: p.nom, rol: p.rol, club: p.club, titulo: n.titulo, desc: n.desc, medio, url, uy: esUY(url), img: (/^https:\/\//.test(info.img || '') ? info.img : '') || n.img, ...etiquetas(n.titulo, n.desc), ctx, tambien: [] };
          const imp = importancia(item); if (imp) item.imp = imp;
          // ¿Lo que cuenta cae un día con actividad de la Selección en el Calendar? (ej. Nacional-Boca el día de la despedida de la sub-20)
          if ((p.rol === 'sel' || p.rol === 'dt') && !item.rumor && eventosDia) {
            for (const f of fechasEn(item.titulo + ' ' + item.desc + ' ' + ctx, ahora)) {
              let evs = []; try { evs = await eventosDia(f); } catch (e) { evs = []; }
              const ev = evs.find(e => !/^cumplea/i.test(e) && !/^complejo (am|pm)/i.test(e));
              if (ev) { const [y, m, d] = f.split('-'); item.imp = { n: 1, motivo: 'Choca con el calendario', hacer: `El ${+d}/${+m} hay «${ev}» en el Calendar` }; break; }
            }
          }
          // ¿Misma historia que una que ya está? Se suma como «también en»
          const gemela = datos.items.concat(nuevas).find(x => x.nom === p.nom && Math.abs(Date.parse(x.t) - t) < 48 * 3600e3 && parecido(x.titulo, item.titulo) >= 0.45);
          if (gemela) {
            if (gemela.url === item.url || gemela.medio === item.medio || (gemela.tambien || []).some(x => x.medio === item.medio)) continue;
            if (item.uy && !gemela.uy) { // manda el medio uruguayo
              const prev = { medio: gemela.medio, url: gemela.url };
              Object.assign(gemela, { titulo: item.titulo, desc: item.desc, medio: item.medio, url: item.url, uy: true, img: item.img || gemela.img, id: item.id });
              gemela.tambien = [prev].concat(gemela.tambien || []);
            } else gemela.tambien = (gemela.tambien || []).concat({ medio: item.medio, url: item.url });
            if (item.descartado) { gemela.descartado = true; gemela.rumor = false; }
            continue;
          }
          nuevas.push(item); tomadas++;
        }
      }
      limpiar();
      const corte = ahora - GUARDA_MS;
      datos.items = nuevas.concat(datos.items).filter(x => Date.parse(x.t) >= corte).sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, 400);
      datos.vistos = [...vistos].slice(-4000);
      datos.act = ahora.toISOString();
      if (motivo !== 'manual' && !soloTemas) datos.turno = turno(ahora, enFechaFifa(html(), ahora));
      if (soloTemas) datos.turnoTemas = horaClave(ahora);
      datos.corridas = [{ t: datos.act, motivo, nuevas: nuevas.length, buscadas, errores, seg: Math.round((Date.now() - ini) / 1000) }].concat(datos.corridas || []).slice(0, 20);
      try { await guardar(KEY, datos); } catch (e) { console.warn('[noticias] no se pudo guardar:', e.message); }
      // Avisos de lo importante: uno por nota (la misma historia en otro medio ya quedó como «también en»). De madrugada (0 a 7h)
      // solo lo grave; lo demás queda pendiente y sale en la primera corrida desde las 8h.
      const noche = mvd(ahora).h < 8;
      const aAvisar = datos.items.filter(x => x.imp && !x.avisado && ahora - Date.parse(x.t) <= VENTANA_MS && (!noche || x.imp.n >= 2)).slice(0, 4);
      for (const x of aAvisar) {
        const quien = x.rol === 'sel' ? x.nom : x.nom.split(' ').slice(-1)[0];
        const ok = await ntfy(`${x.imp.n >= 2 ? '🚨' : '⚠️'} ${x.imp.motivo} · ${quien}`, `${x.titulo}\n${x.medio}\n→ ${x.imp.hacer}`, x.url, x.imp.n >= 2 ? '5' : '4');
        if (ok) x.avisado = ahora.toISOString();
      }
      if (aAvisar.length) { try { await guardar(KEY, datos); } catch (e) {} }
      const comunes = nuevas.filter(n => n.rol !== 'sel' && !n.avisado);
      if (!soloTemas && comunes.length && buscadas) {
        nuevas = comunes;
        const ej = nuevas.slice(0, 3).map(n => `· ${n.nom.split(' ').slice(-1)[0]}: ${n.titulo}`).join('\n');
        await ntfy(`📰 ${nuevas.length} ${nuevas.length === 1 ? 'nota nueva' : 'notas nuevas'} de los convocados`, ej + (nuevas.length > 3 ? `\n… y ${nuevas.length - 3} más` : ''), base + '/#noticias');
      }
      return { ok: true, nuevas: nuevas.length, buscadas, errores };
    } catch (e) { console.warn('[noticias] error:', e.message); return { ok: false, error: e.message }; }
    finally { corriendo = false; }
  }

  async function tick() {
    try {
      await cargar();
      const ahora = new Date(), t = turno(ahora, enFechaFifa(html(), ahora));
      if (t && t !== datos.turno) await correr('turno ' + t);
      else if (horaClave(ahora) !== datos.turnoTemas) await correr('temas ' + horaClave(ahora), true);
    } catch (e) { console.warn('[noticias] tick:', e.message); }
  }
  setTimeout(tick, 60 * 1000);
  setInterval(tick, 10 * 60 * 1000);

  return {
    datos: async () => { await cargar(); const ahora = new Date(); let fifa = false; try { fifa = enFechaFifa(html(), ahora); } catch (e) {} return { act: datos.act, proxima: proximo(ahora, fifa), fechaFifa: fifa, corriendo, items: datos.items, corridas: (datos.corridas || []).slice(0, 5) }; },
    manual: async () => { if (Date.now() - ultimoManual < 10 * 60 * 1000) return { ok: false, error: 'Se actualizó hace menos de 10 minutos' }; ultimoManual = Date.now(); correr('manual'); return { ok: true, arranco: true }; },
  };
}

module.exports = { start, parseBing, leerNota, nombra, esDeEl, importancia, fechasEn, TEMAS, consulta, etiquetas, parecido, turno, enFechaFifa, bloqueado, esUY };
