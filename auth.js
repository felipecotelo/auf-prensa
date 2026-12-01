// ── Escritura protegida (Felipe, 01/12/2026) ─────────────────────────────────
// Antes, cualquiera con la URL podía escribir: /api/save, fotos, Calendar, IA, y Supabase directo
// con la clave pública. Ahora toda escritura necesita una sesión firmada por el servidor:
//   · dueño: entra con la clave de edición (OWNER_KEY) una vez por dispositivo → sesión de 180 días
//   · link restringido: la contraseña del link se verifica ACÁ (antes solo en el navegador) y el
//     link tiene que seguir vivo en "Links" (auf4_links) → sesión de 12 h. Los links de solo lectura no escriben.
// Mientras AUTH_SECRET u OWNER_KEY no estén cargadas en Railway, todo sigue funcionando como antes
// (modo transición), así el deploy no corta a nadie.
'use strict';
const crypto = require('crypto');

const OWNER_TTL = 180 * 24 * 3600 * 1000;
const LINK_TTL = 12 * 3600 * 1000;

function config(env) {
  env = env || process.env;
  const secret = env.AUTH_SECRET || '';
  const ownerKey = env.OWNER_KEY || '';
  return { secret, ownerKey, enforce: !!(secret && ownerKey) };
}

const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const hmac = (secret, data) => b64u(crypto.createHmac('sha256', secret).update(data).digest());
function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function firmar(secret, payload) {
  const body = b64u(JSON.stringify(payload));
  return body + '.' + hmac(secret, body);
}
function verificar(secret, token, now) {
  if (!secret || !token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig || !safeEq(sig, hmac(secret, body))) return null;
  let p; try { p = JSON.parse(unb64u(body).toString('utf8')); } catch (e) { return null; }
  if (!p || typeof p.exp !== 'number' || p.exp < (now || Date.now())) return null;
  return p;
}

// Mismo hash que usa la app para los links restringidos: sha256("tab1,tab2:contraseña"), primeros 24 hex.
function hashLink(tabs, pwd) {
  return crypto.createHash('sha256').update(String(tabs) + ':' + String(pwd)).digest('hex').slice(0, 24);
}
const tabsKey = t => String(t || '').split(',').map(s => s.trim()).filter(Boolean).sort().join(',');

// body: {ownerKey} | {tabs, token, pwd}. linkProfiles: () => Promise<[{tabs:[...], token, ro?}]>
async function login(cfg, body, linkProfiles, now) {
  now = now || Date.now();
  body = body || {};
  if (body.ownerKey != null) {
    if (!cfg.ownerKey || !safeEq(String(body.ownerKey).trim(), cfg.ownerKey)) return { error: 'Clave incorrecta' };
    return { session: firmar(cfg.secret, { r: 'owner', exp: now + OWNER_TTL }), rol: 'owner' };
  }
  const tabs = String(body.tabs || ''), token = String(body.token || ''), pwd = String(body.pwd || '');
  if (!tabs || !token || !pwd) return { error: 'Faltan datos' };
  if (!safeEq(hashLink(tabs, pwd), token)) return { error: 'Contraseña incorrecta' };
  const perfiles = await linkProfiles();
  const p = (perfiles || []).find(x => tabsKey((x.tabs || []).join(',')) === tabsKey(tabs) && (x.token || '') === token);
  if (!p) return { error: 'Este link ya no está activo' };
  if (p.ro === true || p.ro === '1' || p.ro === 1 || body.ro === '1') return { soloLectura: true };
  return { session: firmar(cfg.secret, { r: 'link', t: tabsKey(tabs), exp: now + LINK_TTL }), rol: 'link' };
}

// Rutas que escriben o gastan (IA, Calendar). Lo demás (lecturas) queda abierto como siempre.
function esEscritura(method, path) {
  if (method === 'OPTIONS' || method === 'GET' && path !== '/api/parse-boletin') return false;
  if (method === 'GET') return true; // parse-boletin por URL: descarga y procesa, se protege igual
  return /^\/api\/(save|photos|gcal\/event|redes-tips|redes-conclusiones|parse-boletin|sb\/|auf-stats\/)/.test(path);
}

function middleware(getCfg) {
  return (req, res, next) => {
    const cfg = getCfg();
    if (!cfg.enforce || !esEscritura(req.method, req.path)) return next();
    const s = verificar(cfg.secret, req.get('X-AUF-Session'));
    if (!s) return res.status(401).json({ ok: false, error: 'Sin permiso de edición', auth: true });
    req.aufSession = s;
    next();
  };
}

module.exports = { config, firmar, verificar, hashLink, login, esEscritura, middleware, tabsKey };
