// ── API de sync para los hilos de Claude (Felipe, 17/12/2026) ─────────────────
// Para que los hilos lean y escriban datos de la app sin depender del Chrome de la Mac
// (antes escribían con la sesión de dueño abierta en el Chrome 8394ad6f; si la Mac se
// apagaba, la carga se perdía). Misma receta que la app de finanzas, adaptada: acá los
// «archivos» son las claves `auf4_*` de Supabase (`sync_data`), no archivos en disco.
//
//   GET /sync/estado                     → [{p, sha256, bytes, updated_at}]
//   GET /sync/archivo?p=<clave>          → el valor (JSON) tal cual; header X-Sha256
//   PUT /sync/archivo?p=<clave>&base=<sha> → escribe solo si el servidor sigue en <sha>;
//                                          si no, 409 y no escribe. base=nuevo para crear.
//   GET /sync/respaldos                  → días con respaldo (hora Montevideo, 30 días)
//   GET /sync/respaldo?d=AAAA-MM-DD&p=<clave> → la clave tal como estaba ese día
//
// Auth: header `Authorization: Bearer <SYNC_TOKEN>` (variable de Railway, 24+ caracteres).
// Sin SYNC_TOKEN (o corto) la API queda apagada (503). Límite de intentos fallidos por IP.
// La escritura es atómica: PATCH condicionado a la fecha de la versión leída (si otro
// escribió en el medio, no se toca nada y vuelve 409).
'use strict';
const express = require('express');
const https = require('https');
const crypto = require('crypto');

const BACKUP_PREFIX = '_syncbackup_';
const CLAVE_OK = /^auf4_[A-Za-z0-9_.\-]{1,150}$/;
// Claves que la API nunca escribe (accesos a la app).
const SOLO_LECTURA = new Set(['auf4_links']);
const MAX_BYTES = 8 * 1024 * 1024;
const FALLOS_MAX = 10, FALLOS_VENTANA_MS = 15 * 60 * 1000;

const sha256 = s => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

function claveValida(p) {
  return typeof p === 'string' && CLAVE_OK.test(p) && !p.includes('..') && !p.startsWith('.');
}

// Día en Montevideo (AAAA-MM-DD) de una fecha ISO.
function diaMvd(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Montevideo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// Fecha de un respaldo a partir de su clave (_syncbackup_2026-12-17T15-30-00-000Z).
function fechaRespaldo(key) {
  const m = String(key).slice(BACKUP_PREFIX.length).match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null;
}

function sbFetch(cfg, method, urlPath, body, prefer) {
  return new Promise((resolve, reject) => {
    const url = new URL(cfg.sbUrl + urlPath);
    const payload = body != null ? JSON.stringify(body) : null;
    const headers = { apikey: cfg.sbKey, Authorization: `Bearer ${cfg.sbKey}`, 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = https.request(url, { method, headers }, r => {
      let data = '';
      r.setEncoding('utf8');
      r.on('data', c => data += c);
      r.on('end', () => resolve({ status: r.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('timeout de Supabase')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function sbJson(cfg, method, urlPath, body, prefer) {
  const r = await (cfg.fetch || sbFetch)(cfg, method, urlPath, body, prefer);
  if (r.status >= 400) { const e = new Error(`Supabase ${method} -> ${r.status}: ${String(r.body).slice(0, 200)}`); e.status = r.status; throw e; }
  return r.body ? JSON.parse(r.body) : null;
}

function crear(getCfg) {
  const router = express.Router();
  const fallos = new Map(); // ip → {n, desde}
  const cacheSha = new Map(); // clave → {updated_at, sha, bytes}

  function bloqueada(ip) {
    const f = fallos.get(ip);
    if (!f) return false;
    if (Date.now() - f.desde > FALLOS_VENTANA_MS) { fallos.delete(ip); return false; }
    return f.n >= FALLOS_MAX;
  }
  function anotarFallo(ip) {
    const f = fallos.get(ip);
    if (!f || Date.now() - f.desde > FALLOS_VENTANA_MS) fallos.set(ip, { n: 1, desde: Date.now() });
    else f.n++;
  }

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = getCfg();
    const token = String(cfg.token || '').trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim();
    if (token.length < 24) return res.status(503).json({ ok: false, error: 'API de sync apagada (falta SYNC_TOKEN de 24+ caracteres)' });
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || '?';
    if (bloqueada(ip)) return res.status(429).json({ ok: false, error: 'Demasiados intentos. Probá en 15 minutos.' });
    // Acepta «Bearer <token>» o el token solo, sin espacios ni comillas sobrantes (17/12/2026).
    const crudo = String(req.get('Authorization') || '').trim();
    const dado = crudo.replace(/^Bearer\s+/i, '').trim().replace(/^["']|["']$/g, '').trim();
    const a = Buffer.from(sha256(dado)), b = Buffer.from(sha256(token));
    if (!dado || !crypto.timingSafeEqual(a, b)) { anotarFallo(ip); return res.status(401).json({ ok: false, error: 'Token inválido' }); }
    req.syncCfg = cfg;
    next();
  });

  // Estado: lista de claves con su huella. Solo baja el valor de las claves que cambiaron
  // desde la última consulta (el resto sale de la caché por updated_at), para no gastar egress.
  router.get('/estado', async (req, res) => {
    try {
      const cfg = req.syncCfg;
      const filas = await sbJson(cfg, 'GET', `/rest/v1/sync_data?select=key,updated_at&key=like.auf4_*&order=key.asc`);
      const cambiadas = filas.filter(f => claveValida(f.key) && (!cacheSha.has(f.key) || cacheSha.get(f.key).updated_at !== f.updated_at)).map(f => f.key);
      for (let i = 0; i < cambiadas.length; i += 40) {
        const lote = cambiadas.slice(i, i + 40).map(k => `"${k}"`).join(',');
        const vals = await sbJson(cfg, 'GET', `/rest/v1/sync_data?select=key,value,updated_at&key=in.(${encodeURIComponent(lote)})`);
        for (const v of vals) cacheSha.set(v.key, { updated_at: v.updated_at, sha: sha256(v.value), bytes: Buffer.byteLength(String(v.value)) });
      }
      const vivas = new Set(filas.map(f => f.key));
      for (const k of cacheSha.keys()) if (!vivas.has(k)) cacheSha.delete(k);
      const archivos = filas.filter(f => cacheSha.has(f.key)).map(f => {
        const c = cacheSha.get(f.key);
        return { p: f.key, sha256: c.sha, bytes: c.bytes, updated_at: f.updated_at, solo_lectura: SOLO_LECTURA.has(f.key) };
      });
      res.json({ ok: true, archivos });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  router.get('/archivo', async (req, res) => {
    const p = req.query.p;
    if (!claveValida(p)) return res.status(400).json({ ok: false, error: 'Ruta no permitida' });
    try {
      const filas = await sbJson(req.syncCfg, 'GET', `/rest/v1/sync_data?select=value,updated_at&key=eq.${encodeURIComponent(p)}`);
      if (!filas.length) return res.status(404).json({ ok: false, error: 'No existe' });
      const v = String(filas[0].value);
      res.setHeader('X-Sha256', sha256(v));
      res.setHeader('X-Updated-At', filas[0].updated_at || '');
      res.type('application/json').send(v);
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  router.put('/archivo', express.text({ type: () => true, limit: MAX_BYTES }), async (req, res) => {
    const p = req.query.p, base = String(req.query.base || '');
    if (!claveValida(p)) return res.status(400).json({ ok: false, error: 'Ruta no permitida' });
    if (SOLO_LECTURA.has(p)) return res.status(403).json({ ok: false, error: 'Esa clave no se escribe por la API' });
    if (!base) return res.status(400).json({ ok: false, error: 'Falta base (sha de la versión que bajaste, o «nuevo»)' });
    const texto = typeof req.body === 'string' ? req.body : '';
    try { JSON.parse(texto); } catch (e) { return res.status(400).json({ ok: false, error: 'No es JSON válido: no se escribe' }); }
    const cfg = req.syncCfg;
    const ahora = new Date().toISOString();
    try {
      const filas = await sbJson(cfg, 'GET', `/rest/v1/sync_data?select=value,updated_at&key=eq.${encodeURIComponent(p)}`);
      if (!filas.length) {
        if (base !== 'nuevo') return res.status(409).json({ ok: false, error: 'La clave no existe en el servidor', actual: null });
        const r = await (cfg.fetch || sbFetch)(cfg, 'POST', '/rest/v1/sync_data', [{ key: p, value: texto, updated_at: ahora }], 'return=minimal');
        if (r.status === 409) return res.status(409).json({ ok: false, error: 'Otro la creó recién', actual: null });
        if (r.status >= 400) throw new Error(`Supabase POST -> ${r.status}`);
        return res.json({ ok: true, sha256: sha256(texto), updated_at: ahora });
      }
      const actual = sha256(filas[0].value);
      if (base !== actual) return res.status(409).json({ ok: false, error: 'Cambió en el servidor desde que la bajaste', actual });
      if (actual === sha256(texto)) return res.json({ ok: true, sha256: actual, updated_at: filas[0].updated_at, sin_cambios: true });
      const cond = filas[0].updated_at == null ? 'updated_at=is.null' : `updated_at=eq.${encodeURIComponent(filas[0].updated_at)}`;
      const hechas = await sbJson(cfg, 'PATCH', `/rest/v1/sync_data?key=eq.${encodeURIComponent(p)}&${cond}`, { value: texto, updated_at: ahora }, 'return=representation');
      if (!hechas || !hechas.length) return res.status(409).json({ ok: false, error: 'Otro escribió en el medio: no se tocó nada', actual: null });
      cacheSha.delete(p);
      res.json({ ok: true, sha256: sha256(texto), updated_at: ahora });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  // Respaldos: los snapshots automáticos del servidor (_syncbackup_*), agrupados por día de
  // Montevideo; de cada día cuenta el último. server.js garantiza uno por día y 30 días.
  async function respaldosPorDia(cfg) {
    const filas = await sbJson(cfg, 'GET', `/rest/v1/sync_data?select=key&key=like.${encodeURIComponent(BACKUP_PREFIX + '%')}&order=key.desc`);
    const dias = new Map();
    for (const f of filas) {
      const iso = fechaRespaldo(f.key);
      if (!iso) continue;
      const d = diaMvd(iso);
      if (!dias.has(d)) dias.set(d, { d, clave: f.key, hora: iso, copias: 0 });
      dias.get(d).copias++;
    }
    return [...dias.values()];
  }

  router.get('/respaldos', async (req, res) => {
    try {
      const dias = await respaldosPorDia(req.syncCfg);
      res.json({ ok: true, respaldos: dias.map(x => ({ d: x.d, ultimo: x.hora, copias: x.copias })) });
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  router.get('/respaldo', async (req, res) => {
    const d = String(req.query.d || ''), p = req.query.p;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.status(400).json({ ok: false, error: 'd tiene que ser AAAA-MM-DD' });
    if (!claveValida(p)) return res.status(400).json({ ok: false, error: 'Ruta no permitida' });
    try {
      const dia = (await respaldosPorDia(req.syncCfg)).find(x => x.d === d);
      if (!dia) return res.status(404).json({ ok: false, error: 'No hay respaldo de ese día' });
      const filas = await sbJson(req.syncCfg, 'GET', `/rest/v1/sync_data?select=value&key=eq.${encodeURIComponent(dia.clave)}`);
      const snap = JSON.parse(filas[0].value);
      const fila = snap.find(x => x.key === p);
      if (!fila) return res.status(404).json({ ok: false, error: 'Esa clave no estaba en el respaldo' });
      const v = String(fila.value);
      res.setHeader('X-Sha256', sha256(v));
      res.setHeader('X-Respaldo', dia.hora);
      res.type('application/json').send(v);
    } catch (e) { res.status(502).json({ ok: false, error: e.message }); }
  });

  return router;
}

module.exports = { crear, claveValida, diaMvd, fechaRespaldo, sha256, BACKUP_PREFIX };
