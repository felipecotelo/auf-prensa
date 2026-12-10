// Avisos casi en vivo de los convocados de la Mayor en sus clubes (Felipe, 10/12/2026: «hizo un gol Darwin y me entero por twitter»).
// Cada 90 s el servidor mira en 365scores los partidos del día de los clubes de la última convocatoria de la Mayor (el objeto
// FIFA… más reciente de index.html con `finales`) y, si uno de ellos hace un gol, da una asistencia o lo expulsan, manda una
// notificación al celular de Felipe por ntfy (app gratuita, https://ntfy.sh). Solo lee: no escribe en Supabase ni en la app.
// El tema de ntfy sale de NTFY_TOPIC o, si no está, se deriva de AUTH_SECRET (no queda en el repo). El dueño lo ve en
// /api/alertas/suscribir. Al arrancar, lo que ya pasó en los partidos en juego se marca como visto sin avisar (evita repetidos tras un deploy).
'use strict';

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TICK_MS = 90 * 1000;

// ── Núcleo puro ─────────────────────────────────────────────────────────────
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const FLAG_ISO = em => { try { if (!em) return ''; if (em.codePointAt(0) === 0x1F3F4) return 'gb-eng'; const cp = [...em].map(c => c.codePointAt(0) - 127397); return (cp.length >= 2 && cp[0] >= 65 && cp[0] <= 90) ? String.fromCharCode(cp[0], cp[1]).toLowerCase() : ''; } catch (e) { return ''; } };

// Última convocatoria de la Mayor: [{nom, club, cc}]
function parseConvocados(html) {
  const reC = /\nconst (FIFA[A-Z]{3}\d{2}) = \{/g;
  let c, ult = null;
  while ((c = reC.exec(html))) {
    const fin = html.indexOf('\n};', c.index);
    const bloque = html.slice(c.index, fin < 0 ? c.index + 60000 : fin);
    const mf = bloque.match(/\n  finales: \[([\s\S]*?)\n  \],/);
    if (!mf) continue;
    const noms = [...mf[1].matchAll(/'((?:[^'\\]|\\.)+)'/g)].map(m => m[1]);
    if (noms.length) ult = { ev: c[1], bloque, noms };
  }
  if (!ult) return { ev: null, lista: [] };
  const clubDe = {};
  for (const m of ult.bloque.matchAll(/\{nom:'((?:[^'\\]|\\.)+)',\s*club:'((?:[^'\\]|\\.)+)'(?:,\s*clubPais:'([^']*)')?/g)) clubDe[m[1]] = { club: m[2], cc: FLAG_ISO(m[3]) };
  return { ev: ult.ev, lista: ult.noms.map(n => ({ nom: n, club: (clubDe[n] || {}).club || '', cc: (clubDe[n] || {}).cc || '' })) };
}

// ¿El nombre que publica 365scores es este convocado? Apellido (última palabra) igual y nombre igual o misma inicial;
// o todas las palabras del nombre publicado incluidas en el de la app («Arrascaeta» → Giorgian De Arrascaeta).
function mismoJugador(app, pub) {
  const A = norm(app).split(' '), P = norm(pub).split(' ').filter(Boolean);
  if (!P.length) return false;
  if (P.every(w => A.includes(w)) && P.some(w => w.length >= 4 && w === A[A.length - 1] || A.length > 2 && w === A[A.length - 2])) return true;
  return P[P.length - 1] === A[A.length - 1] && (P.length === 1 ? false : (P[0] === A[0] || P[0][0] === A[0][0] && P[0].length <= 2));
}

const minTxt = e => e.min != null ? `${e.min}${e.extra ? '+' + e.extra : ''}'` : '';

// Eventos de un partido que tocan a convocados → [{key, titulo, texto}]
function avisosDePartido(det, convocados) {
  const out = [];
  const marc = det.marcador ? `${det.home} ${det.marcador} ${det.away}` : `${det.home} - ${det.away}`;
  const quien = n => convocados.find(c => mismoJugador(c.nom, n));
  (det.eventos || []).forEach(e => {
    if (e.tipo === 'Goal') {
      const g = quien(e.jugador), a = e.asistencia ? quien(e.asistencia) : null;
      const res = e.marcador ? `${det.home} ${e.marcador[0]}-${e.marcador[1]} ${det.away}` : marc;
      if (g) out.push({ key: `${det.id}|gol|${e.min}|${g.nom}`, titulo: e.propio ? `Gol en contra de ${g.nom}` : `⚽ Gol de ${g.nom}${e.penal ? ' (penal)' : ''}`, texto: `${minTxt(e)} · ${res}${a ? ` · asistencia de ${a.nom}` : ''} · ${det.liga}` });
      else if (a && !e.propio) out.push({ key: `${det.id}|asis|${e.min}|${a.nom}`, titulo: `🅰️ Asistencia de ${a.nom}`, texto: `${minTxt(e)} · gol de ${e.jugador} · ${res} · ${det.liga}` });
    } else if (e.tipo === 'Card' && e.tarjeta === 'red') {
      const j = quien(e.jugador);
      if (j) out.push({ key: `${det.id}|roja|${e.min}|${j.nom}`, titulo: `🟥 Expulsado ${j.nom}`, texto: `${minTxt(e)} · ${marc} · ${det.liga}` });
    } else if (e.tipo === 'Substitution' && e.lesion) {
      const j = quien(e.sale);
      if (j) out.push({ key: `${det.id}|lesion|${e.min}|${j.nom}`, titulo: `🚑 Salió lesionado ${j.nom}`, texto: `${minTxt(e)} · ${marc} · ${det.liga}` });
    }
  });
  return out;
}

// ── Envío por ntfy ───────────────────────────────────────────────────────────
function topic(env) {
  env = env || process.env;
  if (env.NTFY_TOPIC) return env.NTFY_TOPIC;
  if (!env.AUTH_SECRET) return '';
  return 'baseceleste-' + crypto.createHmac('sha256', env.AUTH_SECRET).update('alertas-convocados').digest('hex').slice(0, 20);
}
function enviar(t, titulo, texto) {
  return new Promise((resolve) => {
    if (!t) return resolve(false);
    const body = Buffer.from(texto, 'utf8');
    const req = https.request({ hostname: 'ntfy.sh', path: '/' + t, method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, Title: encodeURIComponent(titulo), 'X-Tags': 'soccer', 'X-Priority': '4' } }, r => { r.resume(); resolve(r.statusCode < 300); });
    req.on('error', () => resolve(false));
    req.setTimeout(15000, () => { req.destroy(); resolve(false); });
    req.end(body);
  });
}

// ── Ciclo ────────────────────────────────────────────────────────────────────
function start({ dia365, detalle365, resMatch, jugClub }) {
  const estado = { ev: null, convocados: 0, ultimoTick: null, enviados: [], error: null, arranque: new Date().toISOString() };
  const vistos = new Set(), finProcesado = new Set();
  let primera = true, corriendo = false;
  const ymd = d => d.toLocaleDateString('en-CA', { timeZone: 'America/Montevideo' }).replace(/-/g, '');

  async function tick() {
    if (corriendo) return; corriendo = true;
    try {
      const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
      const { ev, lista } = parseConvocados(html);
      let ovr = {}; try { ovr = (await jugClub()) || {}; } catch (e) { ovr = {}; }
      const conv = lista.map(c => { const o = ovr[c.nom]; return (o && o !== 'Retirado') ? { ...c, club: o, cc: FLAG_ISO(ovr[c.nom + '__pais']) || c.cc } : c; }).filter(c => c.club);
      estado.ev = ev; estado.convocados = conv.length;
      const ahora = new Date(), dias = [ymd(ahora)];
      if (Number(ahora.toLocaleString('en-GB', { timeZone: 'America/Montevideo', hour: '2-digit', hour12: false })) < 4) dias.unshift(ymd(new Date(ahora - 86400000)));
      for (const d of dias) {
        const juegos = await dia365(d);
        for (const { m, cc } of juegos) {
          const nombres = [m.homeCompetitor, m.awayCompetitor].map(t => (t && t.name) || '');
          const enJuego = conv.filter(c => nombres.some(n => resMatch(c.club, c.cc, n, cc)));
          if (!enJuego.length) continue;
          const st = m.statusGroup === 3 ? 'vivo' : m.statusGroup === 2 ? 'prog' : 'fin';
          if (st === 'prog') continue;
          if (st === 'fin' && finProcesado.has(m.id)) continue;
          if (st === 'fin' && primera) { finProcesado.add(m.id); continue; }
          const det = await detalle365(m.id);
          for (const a of avisosDePartido(det, enJuego)) {
            if (vistos.has(a.key)) continue;
            vistos.add(a.key);
            if (primera) continue;
            const ok = await enviar(topic(), a.titulo, a.texto);
            estado.enviados.unshift({ t: new Date().toISOString(), titulo: a.titulo, texto: a.texto, ok });
            estado.enviados = estado.enviados.slice(0, 30);
          }
          if (st === 'fin') finProcesado.add(m.id);
        }
      }
      primera = false; estado.error = null;
    } catch (e) { estado.error = e.message; }
    finally { estado.ultimoTick = new Date().toISOString(); corriendo = false; }
  }
  setTimeout(tick, 20000);
  setInterval(tick, TICK_MS);
  return { estado: () => ({ ...estado, activo: !!topic() }), topic: () => topic(), probar: (titulo, texto) => enviar(topic(), titulo, texto) };
}

module.exports = { start, parseConvocados, mismoJugador, avisosDePartido, topic };
