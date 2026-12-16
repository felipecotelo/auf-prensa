// Control de estadísticas de la Selección Mayor contra auf.org.uy (Felipe, 1/12/2026: «tengo que poder confiar en la web»).
// El servidor lee, de a una ficha y con pausa, los partidos y goles con la Mayor que publica auf.org.uy para cada jugador
// con ficha (JUGADORES, campo `auf`) y guarda lo leído en Supabase (`auf4_auf_stats`). NO corrige nada: la app compara
// esos números con los suyos y, si no coinciden, muestra «Revisar partidos de X» en Recordatorios. Lo cargado a mano manda.
// Cuándo corre (Felipe, 15/12/2026; antes era cada 48 h tras un partido + una vez por mes): solo en Fecha FIFA de la Mayor
// (FIFASEP26, FIFANOV26, FIFAMAR27… de index.html): 1) cuando aparece la lista de reservados, 2) cuando aparece la de
// convocados, 3) el día antes de cada partido y 4) 48 h después de cada partido, repitiendo cada día hasta que auf.org.uy
// tenga cargado ese partido (máx. 10 días). Fuera de las Fechas FIFA, una vez por semana.
'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');

const KEY = 'auf4_auf_stats';
const PAUSA_MS = 4000;                 // entre ficha y ficha (auf.org.uy: de a uno, sin ráfagas)
const DIA_MS = 24 * 3600 * 1000;
const ANTES_MS = DIA_MS;               // chequeo previo: desde 24 h antes del partido
const REINTENTO_MS = DIA_MS;           // si AUF todavía no cargó el partido, se vuelve a mirar al día siguiente
const TOPE_MS = 10 * DIA_MS;           // y se deja de insistir a los 10 días
const SEMANA_MS = 7 * DIA_MS;          // fuera de Fecha FIFA, una vez por semana
const DESPUES_MS = 48 * 3600 * 1000;   // espera después de un partido
const TICK_MS = 6 * 3600 * 1000;       // cada cuánto se fija si toca

// ── Núcleo puro (se prueba sin red) ─────────────────────────────────────────
// Jugadores con ficha de auf.org.uy: líneas de JUGADORES como  'Fernando Muslera': {auf:'fernando-muslera', …
function parseFichas(html) {
  const i = html.indexOf('const JUGADORES={');
  if (i < 0) return [];
  const out = [], re = /^\s*(?:'((?:[^'\\]|\\.)+)'|"([^"]+)"):\s*\{auf:'([a-z0-9-]+)'/gm;
  re.lastIndex = i;
  const fin = html.indexOf('\n};', i);
  let m;
  while ((m = re.exec(html)) && (fin < 0 || m.index < fin)) out.push({ nom: m[1] != null ? m[1].replace(/\\'/g, "'") : m[2], slug: m[3] });
  // Si un nombre aparece dos veces, manda la última (como en el objeto JS)
  const porNom = new Map(); out.forEach(f => porNom.set(f.nom, f));
  return [...porNom.values()];
}

// Fechas de los partidos de la Mayor cargados en las Fechas FIFA (const FIFA… = { … partidosData: [ {fecha:'AAAA-MM-DD', hora:'H:MM' …} ] })
function parsePartidosMayor(html) {
  const out = [], reC = /\nconst (FIFA[A-Z]{3}\d{2}) = \{/g;
  let c;
  while ((c = reC.exec(html))) {
    const j = html.indexOf('partidosData:', c.index);
    if (j < 0 || j - c.index > 20000) continue;
    const k = html.indexOf('\n  ],', j);
    const bloque = html.slice(j, k < 0 ? j + 5000 : k);
    const reP = /\{fecha:'(\d{4}-\d{2}-\d{2})'([^\n]*)/g;
    let p;
    while ((p = reP.exec(bloque))) {
      const hm = p[2].match(/\bhora:\s*'(\d{1,2}):(\d{2})'/);
      const h = hm ? hm[1].padStart(2, '0') + ':' + hm[2] : '23:00';
      const ini = Date.parse(p[1] + 'T' + h + ':00-03:00');
      out.push({ ev: c[1], fecha: p[1], ini, t: ini + 2 * 3600 * 1000 }); // t = fin aprox. del partido, hora de Uruguay
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

// Listas de cada Fecha FIFA: si ya están cargados los reservados (`reservados: {…}`) y los convocados (`finales: ['…']`).
function parseListasMayor(html) {
  const out = [], reC = /\nconst (FIFA[A-Z]{3}\d{2}) = \{/g;
  let c;
  while ((c = reC.exec(html))) {
    const fin = html.indexOf('\n};', c.index);
    const b = html.slice(c.index, fin < 0 ? c.index + 40000 : fin);
    const desde = (b.match(/\n\s*desde:\s*'(\d{4}-\d{2}-\d{2})'/) || [])[1] || '';
    const hasta = (b.match(/\n\s*hasta:\s*'(\d{4}-\d{2}-\d{2})'/) || [])[1] || '';
    out.push({ ev: c[1], desde, hasta, reservados: /\n\s*reservados:\s*\{/.test(b), finales: /\n\s*finales:\s*\[\s*'/.test(b) });
  }
  return out;
}

// ¿Toca correr? Devuelve {motivo, hito} o null. `hito` se anota en el estado para no repetir; el de después del partido
// (`post`) se anota recién cuando auf.org.uy ya tiene cargado ese partido (o a los 10 días).
function motivoCorrida(estado, partidos, ahora, listas = []) {
  const ult = estado && estado.corrida && estado.corrida.fin ? Date.parse(estado.corrida.fin) : 0;
  const hechos = new Set((estado && estado.hitos) || []);
  const hoy = new Date(ahora - 3 * 3600 * 1000).toISOString().slice(0, 10); // fecha de Uruguay
  const ddmm = f => f.split('-').reverse().join('/');
  for (const l of listas) {
    if (!l.hasta || l.hasta < hoy) continue; // Fechas FIFA ya terminadas: nada para atrás
    if (l.reservados && !hechos.has(l.ev + ':reservados')) return { motivo: 'lista de reservados (' + l.ev + ')', hito: l.ev + ':reservados' };
    if (l.finales && !hechos.has(l.ev + ':convocados')) return { motivo: 'lista de convocados (' + l.ev + ')', hito: l.ev + ':convocados' };
  }
  for (const p of partidos) {
    const k = p.ev + ':pre:' + p.fecha;
    if (ahora >= p.ini - ANTES_MS && ahora < p.ini && !hechos.has(k)) return { motivo: 'antes del partido del ' + ddmm(p.fecha), hito: k };
  }
  for (const p of partidos) {
    const k = p.ev + ':post:' + p.fecha;
    if (hechos.has(k) || ahora < p.t + DESPUES_MS || ahora > p.t + TOPE_MS) continue;
    if (ult && ahora - ult < REINTENTO_MS && ult >= p.t + DESPUES_MS) continue; // ya se miró hoy y AUF no lo tenía
    return { motivo: '48 h después del partido del ' + ddmm(p.fecha), hito: k, fecha: p.fecha, tope: p.t + TOPE_MS };
  }
  const enFechaFifa = listas.some(l => l.desde && l.hasta && l.desde <= hoy && hoy <= l.hasta);
  if (!ult) return { motivo: 'primer control' };
  if (!enFechaFifa && ahora - ult >= SEMANA_MS) return { motivo: 'control semanal' };
  return null;
}

// Partidos y goles con la Selección Mayor en la ficha de auf.org.uy (formato verificado el 1/12/2026 con la de Muslera):
//   SELECCIÓN MAYOR … <strong>137</strong> <p>Partidos</p> … <strong>0</strong> <p>Gol</p> … <strong>12.330</strong> <p>Minutos</p>
// Devuelve {pj, g, min} o null si la página no trae el bloque de la Mayor.
function parseFichaAuf(html) {
  const s = String(html || '');
  const i = s.search(/SELECCI(?:Ó|&Oacute;|&#211;)N\s+MAYOR/i);
  if (i < 0) return null;
  const seg = s.slice(i, i + 8000);
  const num = lbl => { const m = seg.match(new RegExp('<strong[^>]*>\\s*([\\d.]+)\\s*</strong>\\s*<p[^>]*>\\s*' + lbl + '\\s*</p>', 'i')); return m ? parseInt(m[1].replace(/\./g, ''), 10) : null; };
  const pj = num('Partidos?');
  if (pj == null) return null;
  // Último partido con la Mayor (dd/mm/aaaa → aaaa-mm-dd): la app solo compara jugadores con partidos desde 2000 (lo anterior está incompleto en auf.org.uy).
  const u = s.slice(Math.max(0, i - 4000), i + 8000).match(/ltimo Partido\s*<\/p>\s*<span[^>]*>\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  return { pj, g: num('Gol(?:es)?'), min: num('Minutos?'), ult: u ? u[3] + '-' + u[2] + '-' + u[1] : null };
}

// ── Red y programación ──────────────────────────────────────────────────────
function getLatin1(url, n = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (auf-prensa)' }, timeout: 25000 }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && n < 3) { r.resume(); return getLatin1(new URL(r.headers.location, url).href, n + 1).then(resolve, reject); }
      const ch = []; r.on('data', c => ch.push(c));
      r.on('end', () => {
        const buf = Buffer.concat(ch);
        if (r.statusCode >= 400) return reject(new Error('HTTP ' + r.statusCode));
        const ct = String(r.headers['content-type'] || '');
        resolve(/utf-?8/i.test(ct) ? buf.toString('utf8') : buf.toString('latin1'));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
const dormir = ms => new Promise(r => setTimeout(r, ms));

function start(opts) {
  const { sbUrl, sbKey } = opts;
  const indexPath = opts.indexPath || path.join(__dirname, 'public', 'index.html');
  const sb = (method, pathq, body, prefer) => new Promise((resolve, reject) => {
    const url = new URL(sbUrl + pathq), payload = body != null ? JSON.stringify(body) : null;
    const headers = { apikey: sbKey, Authorization: 'Bearer ' + sbKey, 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = https.request(url, { method, headers, timeout: 20000 }, r => {
      let d = ''; r.on('data', c => d += c);
      r.on('end', () => r.statusCode >= 400 ? reject(new Error('Supabase ' + method + ' ' + r.statusCode + ' ' + d)) : resolve(d));
    });
    req.on('timeout', () => req.destroy(new Error('timeout supabase')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
  const leerEstado = async () => { const rows = JSON.parse(await sb('GET', `/rest/v1/sync_data?key=eq.${KEY}&select=value`) || '[]'); return rows.length ? JSON.parse(rows[0].value) : {}; };
  const guardar = est => sb('POST', '/rest/v1/sync_data?on_conflict=key', [{ key: KEY, value: JSON.stringify(est), updated_at: new Date().toISOString() }], 'resolution=merge-duplicates,return=minimal');

  let corriendo = false;
  async function correr(motivo, m = {}) {
    if (corriendo) return { ok: false, error: 'ya está corriendo' };
    corriendo = true;
    try {
      const html = fs.readFileSync(indexPath, 'utf8');
      const fichas = parseFichas(html);
      if (!fichas.length) throw new Error('no encontré fichas con auf.org.uy en JUGADORES');
      const prev = await leerEstado().catch(() => ({}));
      const jug = {}, errores = [];
      const inicio = new Date().toISOString();
      console.log(`[auf-stats] arranca (${motivo}): ${fichas.length} fichas`);
      for (const f of fichas) {
        try {
          const r = parseFichaAuf(await getLatin1(`https://www.auf.org.uy/${f.slug}/`));
          if (r) jug[f.nom] = { slug: f.slug, pj: r.pj, g: r.g, min: r.min, ult: r.ult, leido: new Date().toISOString() };
          else errores.push(f.nom + ': sin estadísticas en la ficha');
        } catch (e) { errores.push(f.nom + ': ' + e.message); }
        await dormir(PAUSA_MS);
      }
      // Si una ficha falló esta vez, se conserva lo último que se leyó de ella (con su fecha).
      Object.entries((prev && prev.jug) || {}).forEach(([n, v]) => { if (!jug[n] && fichas.some(f => f.nom === n)) jug[n] = v; });
      // Hito cumplido: listas y previa siempre; después del partido, solo si auf.org.uy ya lo cargó (o pasó el tope).
      const hitos = ((prev && prev.hitos) || []).slice(-200);
      const cargado = !m.fecha || Object.values(jug).some(v => v.ult && v.ult >= m.fecha) || Date.now() > (m.tope || 0);
      if (m.hito && cargado && !hitos.includes(m.hito)) hitos.push(m.hito);
      const est = { v: 1, corrida: { inicio, fin: new Date().toISOString(), motivo, fichas: fichas.length, leidas: fichas.length - errores.length, errores: errores.slice(0, 40) }, jug, hitos };
      await guardar(est);
      console.log(`[auf-stats] listo: ${est.corrida.leidas}/${fichas.length} fichas leídas` + (errores.length ? ` · ${errores.length} con error` : ''));
      return { ok: true, leidas: est.corrida.leidas, fichas: fichas.length };
    } finally { corriendo = false; }
  }

  async function tick() {
    try {
      const html = fs.readFileSync(indexPath, 'utf8');
      const m = motivoCorrida(await leerEstado(), parsePartidosMayor(html), Date.now(), parseListasMayor(html));
      if (m) await correr(m.motivo, m);
    } catch (e) { console.warn('[auf-stats] error:', e.message); }
  }
  setTimeout(tick, 3 * 60000);
  setInterval(tick, TICK_MS);
  return { correr, estado: () => ({ corriendo }) };
}

module.exports = { start, parseFichas, parsePartidosMayor, parseListasMayor, motivoCorrida, parseFichaAuf, KEY };
