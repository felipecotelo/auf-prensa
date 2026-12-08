#!/usr/bin/env node
// Revisión contra Transfermarkt. NO modifica public/index.html: genera un informe para revisar a mano.
//
// Uso:
//   node scripts/revisar_tm.js clubes            → todos los jugadores con tmId: club de la app vs. club en Transfermarkt
//   node scripts/revisar_tm.js doble-nac         → juveniles de los ciclos vigentes: lugar de nacimiento vs. JUV_PAIS_SEC
//   Opciones:
//     --fuente railway   (por defecto) consulta https://baseceleste.up.railway.app/api/tm/:id
//     --fuente tm        consulta transfermarkt.es directo (sirve desde la Mac si Railway no llega)
//     --buscar           (doble-nac) a los juveniles sin tmId los busca por nombre y acepta solo si coincide la fecha de nacimiento
//     --salida archivo.md  escribe el informe ahí (además de imprimirlo)
//
// Si falla más de la mitad de las consultas (Transfermarkt bloquea ráfagas), el informe lo dice arriba de todo y la corrida
// deja un aviso amarillo, pero NO queda en rojo: un bloqueo de TM es esperable y no debe mandar mails de «Run failed» (8/12/2026).
// Solo sale con código 1 si el script se rompe.
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const ARGS = process.argv.slice(2);
const MODO = ARGS[0];
const opt = (k, d) => { const i = ARGS.indexOf(k); return i < 0 ? d : (ARGS[i + 1] && !ARGS[i + 1].startsWith('--') ? ARGS[i + 1] : true); };
const FUENTE = opt('--fuente', 'railway');
const BUSCAR = ARGS.includes('--buscar');
const SALIDA = opt('--salida', null);
const BASE = process.env.BASE_URL || 'https://baseceleste.up.railway.app';
const HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

if (!['clubes', 'doble-nac'].includes(MODO)) {
  console.error('Uso: node scripts/revisar_tm.js clubes|doble-nac [--fuente railway|tm] [--buscar] [--salida informe.md]');
  process.exit(2);
}

// ── HTTP ─────────────────────────────────────────────────────────────
function get(url, hops = 0) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'es', 'Accept': 'text/html,application/json' } }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && hops < 4) {
        r.resume(); return get(new URL(r.headers.location, url).toString(), hops + 1).then(resolve, reject);
      }
      const ch = []; r.on('data', c => ch.push(c));
      r.on('end', () => resolve({ status: r.statusCode, body: Buffer.concat(ch).toString('utf8') }));
    }).on('error', reject).setTimeout(45000, function () { this.destroy(new Error('timeout')); });
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// El mismo parser que usa server.js (/api/tm/:id), para que la Mac y Railway lean igual.
function loadParser() {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const a = s.indexOf('function parseTmProfile');
  const b = s.indexOf('\n}\n', a) + 3;
  return eval('(' + s.slice(a, b) + ')');
}
const parseTmProfile = loadParser();

async function perfil(id) {
  if (FUENTE === 'tm') {
    const r = await get(`https://www.transfermarkt.es/x/profil/spieler/${id}`);
    if (r.status !== 200) throw new Error('Transfermarkt respondió ' + r.status);
    const d = parseTmProfile(r.body);
    if (!d.name && !d.dateOfBirth) throw new Error('página sin datos de jugador (¿bloqueo o cambio de formato?)');
    return d;
  }
  const r = await get(`${BASE}/api/tm/${id}`);
  let d; try { d = JSON.parse(r.body); } catch (e) { throw new Error('Railway respondió ' + r.status + ' (no JSON)'); }
  if (d.error) throw new Error(d.error);
  if (MODO === 'doble-nac' && !('birthCountry' in d)) throw new Error('Railway todavía no devuelve el lugar de nacimiento (falta el deploy de este cambio): usá --fuente tm');
  return d;
}
async function buscar(nombre) {
  if (FUENTE === 'tm') return []; // la búsqueda directa vive en scripts/tm_buscar.py
  const r = await get(`${BASE}/api/tm/buscar?q=${encodeURIComponent(nombre)}`);
  try { const d = JSON.parse(r.body); return Array.isArray(d) ? d : []; } catch (e) { return []; }
}

// ── Datos de la app ──────────────────────────────────────────────────
const HTML = fs.readFileSync(HTML_PATH, 'utf8');
const unq = s => s.replace(/\\'/g, "'");

// Todas las apariciones {nom:'…', … tmId:N …} en una línea.
function apariciones() {
  const m = new Map();
  for (const x of HTML.matchAll(/\{[^{}\n]*?nom:'((?:[^'\\]|\\.)*)'[^{}\n]*?\}/g)) {
    const nom = unq(x[1]);
    const e = m.get(nom) || { tm: new Set(), fn: new Set(), club: new Set() };
    const t = x[0].match(/\btmId:(\d+)/); if (t) e.tm.add(+t[1]);
    const f = x[0].match(/\bfechaNac:'([^']*)'/); if (f && f[1]) e.fn.add(f[1]);
    const c = x[0].match(/\bclub:'((?:[^'\\]|\\.)*)'/); if (c && c[1]) e.club.add(unq(c[1]));
    m.set(nom, e);
  }
  return m;
}

// Base de clubes de la app ('Nombre|pais|alias;alias',): normaliza el nombre de TM al de la app (y su escudo).
function baseClubes() {
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(u-?\d{2}|sub-?\d{2}|jugend|reservas?|ii|b)\b/g, '').replace(/[^a-z0-9]/g, '');
  const db = new Map();
  for (const m of HTML.matchAll(/^ *'([^'|]+)\|([a-z-]+)\|([^']*)',/gm)) {
    for (const a of [m[1], ...m[3].split(';').filter(Boolean)]) if (!db.has(norm(a))) db.set(norm(a), m[1]);
  }
  return { norm, a: s => db.get(norm(s || '')) || null };
}

// JUVENILES vigentes: se evalúa el objeto tal cual está en la página (los nombres que no existen acá valen []).
function juvenilesVigentes() {
  const i = HTML.indexOf('const JUVENILES = {');
  if (i < 0) throw new Error('no encontré const JUVENILES en index.html');
  const fin = HTML.indexOf('\n};', i);
  const src = 'var JUVENILES' + HTML.slice(i + 'const JUVENILES'.length, fin + 3);
  const P = new Proxy({}, { has: (t, k) => !(k in globalThis) && k !== 'JUVENILES', get: () => [] });
  const J = new Function('P', 'with(P){' + src + ';return JUVENILES}')(P);
  const anio = new Date().getFullYear();
  const out = new Map(); // nom -> Set(categorías)
  for (const [cat, c] of Object.entries(J)) {
    if (!c || !c.activa || !c.anos) continue;
    for (const [k, a] of Object.entries(c.anos)) {
      const ys = String(k).match(/\d{4}/g) || [];
      if (!ys.length || Math.max(...ys.map(Number)) < anio) continue; // ciclo terminado
      const walk = o => {
        if (Array.isArray(o)) return o.forEach(walk);
        if (o && typeof o === 'object') { if (o.nom) { if (!out.has(o.nom)) out.set(o.nom, new Set()); out.get(o.nom).add(c.label || cat); } Object.values(o).forEach(walk); }
      };
      walk(a);
    }
  }
  // Lista larga de la Sub-20 (se declara aparte)
  const ll = HTML.indexOf('const SUB20_LISTA_LARGA');
  if (ll >= 0) for (const x of HTML.slice(ll, HTML.indexOf('];', ll)).matchAll(/nom:'((?:[^'\\]|\\.)*)'/g)) {
    const n = unq(x[1]); if (!out.has(n)) out.set(n, new Set()); out.get(n).add('Sub-20 (lista larga)');
  }
  return out;
}
function paisSecActual() {
  const i = HTML.indexOf('window.JUV_PAIS_SEC={');
  const seg = HTML.slice(i, HTML.indexOf('};', i));
  const m = new Map();
  for (const x of seg.matchAll(/'((?:[^'\\]|\\.)*)':\['([^']*)','([^']*)'\]/g)) m.set(unq(x[1]), x[3]);
  return m;
}

// ── Consultas con tolerancia a fallos ───────────────────────────────
async function consultarTodos(items, fn) {
  const res = []; let i = 0, fallas = 0;
  const pausa = FUENTE === 'tm' ? 1500 : 300;
  await Promise.all([0, 1].map(async () => {
    while (i < items.length) {
      const it = items[i++];
      try { res.push({ ...it, tm: await fn(it) }); }
      catch (e) { fallas++; res.push({ ...it, err: e.message }); }
      await sleep(pausa);
      if (res.length % 25 === 0 && res.length !== consultarTodos._ult) { consultarTodos._ult = res.length; console.error(`  … ${res.length}/${items.length}`); }
    }
  }));
  return { res, fallas };
}

const BANDERA = { 'Argentina': '🇦🇷', 'Brasil': '🇧🇷', 'España': '🇪🇸', 'Italia': '🇮🇹', 'México': '🇲🇽', 'Estados Unidos': '🇺🇸', 'Francia': '🇫🇷', 'Alemania': '🇩🇪', 'Portugal': '🇵🇹', 'Chile': '🇨🇱', 'Paraguay': '🇵🇾', 'Venezuela': '🇻🇪', 'Colombia': '🇨🇴', 'Perú': '🇵🇪', 'Ecuador': '🇪🇨', 'Bolivia': '🇧🇴', 'Suiza': '🇨🇭', 'Inglaterra': '🏴', 'Australia': '🇦🇺', 'Canadá': '🇨🇦', 'Suecia': '🇸🇪', 'Países Bajos': '🇳🇱', 'Bélgica': '🇧🇪', 'Israel': '🇮🇱', 'Japón': '🇯🇵' };

async function modoDobleNac() {
  const ap = apariciones();
  const juv = juvenilesVigentes();
  const sec = paisSecActual();
  const items = [], sinTm = [];
  for (const [nom, cats] of juv) {
    const e = ap.get(nom) || { tm: new Set(), fn: new Set() };
    const base = { nom, cats: [...cats].join(', '), fn: [...e.fn][0] || null };
    if (e.tm.size) items.push({ ...base, id: [...e.tm][0] }); else sinTm.push(base);
  }
  console.error(`Juveniles vigentes: ${juv.size} (con tmId: ${items.length}, sin tmId: ${sinTm.length}). Fuente: ${FUENTE}`);
  const { res, fallas } = await consultarTodos(items, it => perfil(it.id));

  let encontrados = [];
  if (BUSCAR && sinTm.length) {
    console.error(`Buscando por nombre ${sinTm.length} juveniles sin tmId (solo se acepta si coincide la fecha de nacimiento)…`);
    const b = await consultarTodos(sinTm.filter(x => x.fn), async it => {
      const c = (await buscar(it.nom)).filter(x => x.dateOfBirth === it.fn);
      if (c.length !== 1) throw new Error(c.length ? 'más de un candidato' : 'sin coincidencia');
      return { ...(await perfil(c[0].id)), _id: c[0].id };
    });
    encontrados = b.res.filter(x => x.tm).map(x => ({ ...x, id: x.tm._id, nuevoTmId: true }));
  }

  const todos = [...res, ...encontrados];
  const ok = todos.filter(x => x.tm);
  const nacFuera = ok.filter(x => x.tm.birthCountry && x.tm.birthCountry !== 'Uruguay');
  const sinLugar = ok.filter(x => !x.tm.birthCountry);
  const alta = nacFuera.filter(x => !sec.has(x.nom));
  const yaOk = nacFuera.filter(x => sec.has(x.nom));
  const nacUy = new Set(ok.filter(x => x.tm.birthCountry === 'Uruguay').map(x => x.nom));
  const sacar = [...sec.keys()].filter(n => nacUy.has(n));
  const fnDistinta = ok.filter(x => x.fn && x.tm.dateOfBirth && x.fn !== x.tm.dateOfBirth);
  const otraNac = ok.filter(x => (x.tm.nationalities || []).some(n => n !== 'Uruguay') && x.tm.birthCountry === 'Uruguay');
  const tmLink = id => `[TM](https://www.transfermarkt.es/x/profil/spieler/${id})`;
  const fila = x => `| ${x.nom} | ${x.cats} | ${x.tm.birthPlace || '—'} (${x.tm.birthCountry || '?'}) | ${(x.tm.nationalities || []).join(' / ') || '—'} | ${tmLink(x.id)}${x.nuevoTmId ? ' · tmId nuevo ' + x.id : ''} |`;
  const cab = '| Jugador | Selección | Lugar de nacimiento | Nacionalidades en TM | Fuente |\n|---|---|---|---|---|';

  const L = [];
  L.push(`# Revisión de doble nacionalidad · juveniles vigentes`);
  L.push(`_${new Date().toLocaleString('es-UY', { timeZone: 'America/Montevideo' })} · criterio: se marca a quien NACIÓ en otro país (JUV_PAIS_SEC)._`);
  L.push('');
  L.push(`Juveniles en ciclos vigentes: **${juv.size}** · consultados en Transfermarkt: **${ok.length}** · fallaron: **${fallas}** · sin tmId: **${sinTm.length - encontrados.length}**`);
  L.push('');
  L.push(`## Para agregar a JUV_PAIS_SEC (${alta.length})`);
  L.push(alta.length ? cab + '\n' + alta.map(fila).join('\n') : '_Ninguno._');
  L.push('');
  if (alta.length) {
    L.push('Líneas listas para pegar (revisar la bandera):');
    L.push('```js');
    alta.forEach(x => L.push(`  '${x.nom.replace(/'/g, "\\'")}':['${BANDERA[x.tm.birthCountry] || '🏳️'}','${x.tm.birthCountry}'], // nació en ${x.tm.birthPlace || x.tm.birthCountry} (Transfermarkt)`));
    L.push('```');
    L.push('');
  }
  L.push(`## Para sacar de JUV_PAIS_SEC: Transfermarkt dice que nacieron en Uruguay (${sacar.length})`);
  L.push(sacar.length ? sacar.map(n => '- ' + n).join('\n') : '_Ninguno._');
  L.push('');
  L.push(`## Ya marcados y confirmados (${yaOk.length})`);
  L.push(yaOk.length ? yaOk.map(x => `- ${x.nom}: ${x.tm.birthPlace || ''} (${x.tm.birthCountry}) · en la app: ${sec.get(x.nom)}${sec.get(x.nom) !== x.tm.birthCountry ? ' ⚠️ no coincide' : ''}`).join('\n') : '_Ninguno._');
  L.push('');
  L.push(`## Nacidos en Uruguay con otro pasaporte (no se marcan por el criterio, solo para que lo sepas) (${otraNac.length})`);
  L.push(otraNac.length ? otraNac.map(x => `- ${x.nom}: ${x.tm.nationalities.join(' / ')}`).join('\n') : '_Ninguno._');
  L.push('');
  L.push(`## Sin lugar de nacimiento en Transfermarkt (${sinLugar.length})`);
  L.push(sinLugar.length ? sinLugar.map(x => `- ${x.nom} (${x.cats}) ${tmLink(x.id)}`).join('\n') : '_Ninguno._');
  L.push('');
  L.push(`## ⚠️ Fecha de nacimiento distinta: puede ser otro jugador con el mismo tmId (${fnDistinta.length})`);
  L.push(fnDistinta.length ? fnDistinta.map(x => `- ${x.nom}: app ${x.fn} · TM ${x.tm.dateOfBirth} (${x.tm.name || '?'}) ${tmLink(x.id)}`).join('\n') : '_Ninguno._');
  L.push('');
  const fallidos = todos.filter(x => x.err && x.id);
  L.push(`## No se pudo consultar (${fallidos.length})`);
  L.push(fallidos.length ? fallidos.map(x => `- ${x.nom} (tmId ${x.id}): ${x.err}`).join('\n') : '_Ninguno._');
  L.push('');
  const resto = sinTm.filter(x => !encontrados.some(e => e.nom === x.nom));
  L.push(`## Sin tmId en la app: revisar a mano (${resto.length})`);
  L.push(resto.length ? resto.map(x => `- ${x.nom} (${x.cats})${x.fn ? ' · ' + x.fn : ''}`).join('\n') : '_Ninguno._');
  return { texto: L.join('\n'), total: items.length, fallas };
}

async function modoClubes() {
  const ap = apariciones();
  const cl = baseClubes();
  const items = [];
  for (const [nom, e] of ap) if (e.tm.size) items.push({ nom, id: [...e.tm][0], clubes: [...e.club] });
  const porId = new Map(); items.forEach(x => { if (!porId.has(x.id)) porId.set(x.id, x); });
  const lista = [...porId.values()];
  console.error(`Jugadores con tmId: ${lista.length}. Fuente: ${FUENTE}`);
  const { res, fallas } = await consultarTodos(lista, it => perfil(it.id));
  const cambios = [];
  for (const x of res.filter(r => r.tm)) {
    const tmClub = x.tm.club && x.tm.club.name;
    if (!tmClub) continue;
    const enApp = cl.a(tmClub);
    const actual = x.clubes.map(c => cl.a(c) || c);
    if (enApp && actual.includes(enApp)) continue;
    if (!enApp && x.clubes.some(c => cl.norm(c) === cl.norm(tmClub))) continue;
    cambios.push(`| ${x.nom} | ${x.clubes.join(' / ') || '—'} | ${tmClub} | ${enApp || '⚠️ no está en la base de escudos'} | [TM](https://www.transfermarkt.es/x/profil/spieler/${x.id}) |`);
  }
  const L = [`# Clubes: app vs. Transfermarkt`, `_${new Date().toLocaleString('es-UY', { timeZone: 'America/Montevideo' })}_`, '',
    `Consultados: **${res.length - fallas}** · fallaron: **${fallas}** · con club distinto: **${cambios.length}**`, '',
    'La app no se toca sola: el club define el escudo, así que cada cambio se confirma a mano (scripts/aplicar_tm.py).', '',
    '| Jugador | Club en la app | Club en Transfermarkt | Club de la base (escudo) | Fuente |', '|---|---|---|---|---|', ...cambios];
  return { texto: L.join('\n'), total: lista.length, fallas };
}

(async () => {
  const { texto, total, fallas } = MODO === 'clubes' ? await modoClubes() : await modoDobleNac();
  const bloqueo = total && fallas / total > 0.5;
  const aviso = bloqueo ? `> ⚠️ Fallaron ${fallas} de ${total} consultas: Transfermarkt bloqueó la ráfaga o Railway no respondió. El informe está incompleto; correrlo desde la Mac (--fuente tm).\n\n` : '';
  console.log(aviso + texto);
  if (SALIDA) fs.writeFileSync(SALIDA, aviso + texto + '\n');
  if (bloqueo && process.env.GITHUB_ACTIONS) console.log(`::warning::Fallaron ${fallas} de ${total} consultas a Transfermarkt (bloqueo esperable). Informe incompleto.`);
})().catch(e => { console.error('✗', e.message); process.exit(1); });
