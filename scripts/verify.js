#!/usr/bin/env node
/* Prueba de Base Celeste abriéndola de verdad (Felipe, 23/12/2026).
 *
 * Abre public/index.html en un navegador, en compu (1440) y en celu (390), con los datos reales de la app,
 * recorre todas las pestañas y falla si algo se ve roto:
 *   - error de JavaScript al abrir la app o al entrar a una pestaña
 *   - pestaña vacía o que no abre
 *   - «undefined», «NaN», «null» u «[object Object]» a la vista
 *   - la página se va de ancho (scroll horizontal)
 *   - una foto o escudo de public/ que no existe
 *   - estilos o íconos que no cargaron
 *
 * NUNCA escribe: los datos se leen y toda escritura (POST, PUT, DELETE, websocket) muere acá adentro.
 *
 * Uso:
 *   node scripts/verify.js                  prueba lo que hay en la carpeta
 *   node scripts/verify.js --contra <ref>   si algo falla, lo compara con <ref> y solo frena por lo nuevo
 *   node scripts/verify.js --punta <ref>    prueba el index.html de ese commit
 *   node scripts/verify.js --fotos <dir>    dónde dejar las capturas (por defecto, una carpeta temporal)
 *   node scripts/verify.js --solo <texto>   solo las pestañas cuyo nombre contiene el texto
 *
 * Sale con 0 si está bien, 1 si hay algo roto, 3 si no se pudo probar (sin Playwright o sin conexión a los datos).
 */
const fs = require('fs'), os = require('os'), path = require('path');
const { execFile, execFileSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..'), PUBLIC = path.join(RAIZ, 'public');
const PROD = 'https://baseceleste.up.railway.app';
const ORIGEN = 'http://verify.localhost';
const CACHE = path.join(os.homedir(), '.cache', 'auf-verify');
const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
const FOTOS = path.resolve(arg('fotos') || fs.mkdtempSync(path.join(os.tmpdir(), 'auf-verify-')));
const SOLO = arg('solo');
// Lo único que se le pide a producción, y siempre con GET. Lo que no está acá responde vacío.
const API_LECTURA = /^\/api\/(ranking-fifa|futbol-uy|partido-detalle|partidos-reservados|sud20-2027|descenso-uy|noticias$|calendario-anual|mis-idas|photos|ping)/;
const TIPOS = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'application/javascript', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', webp: 'image/webp', gif: 'image/gif', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf' };
const tipo = f => TIPOS[f.split('.').pop().toLowerCase()] || 'application/octet-stream';

class NoSePudo extends Error {}

function curl(url, extra = []) {
  return new Promise(ok => execFile('curl', ['-sS', '-L', '-m', '25', '-w', '\n%{http_code} %{content_type}', ...extra, url],
    { encoding: 'buffer', maxBuffer: 64 << 20 }, (e, out) => {
      if (e) return ok({ status: 0, body: Buffer.alloc(0), ct: '' });
      const i = out.lastIndexOf(10), [st, ...ct] = out.subarray(i + 1).toString().split(' ');
      ok({ status: +st, body: out.subarray(0, i), ct: ct.join(' ') });
    }));
}

/** Archivo de una librería de cdn.jsdelivr.net/npm/<paquete>@<versión>/<ruta>: del caché, del CDN o de npm. */
const _libs = {};
function libreria(url) {
  return _libs[url] = _libs[url] || (async () => {
    const m = url.match(/\/npm\/((?:@[^/]+\/)?[^@/]+)@([^/]+)\/([^?#]+)/);
    if (!m) return null;
    const dir = path.join(CACHE, m[1].replace('/', '__') + '@' + m[2]), f = path.join(dir, 'package', m[3]);
    if (!fs.existsSync(f)) {
      const r = await curl(url);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      if (r.status === 200) fs.writeFileSync(f, r.body);
      else {
        try {
          const tgz = execFileSync('npm', ['pack', '--silent', m[1] + '@' + m[2]], { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
          execFileSync('tar', ['-xzf', tgz], { cwd: dir });
        } catch (_) { throw new NoSePudo('no pude bajar la librería ' + m[1]); }
      }
    }
    // jsdelivr minifica solo: en el paquete de npm el «.min.js» puede no estar
    const g = [f, f.replace(/\.min\.(js|css)$/, '.$1')].find(x => fs.existsSync(x));
    if (!g) throw new NoSePudo('no encontré ' + m[3] + ' en la librería ' + m[1]);
    return { status: 200, body: fs.readFileSync(g), contentType: tipo(f), headers: { 'access-control-allow-origin': '*' } };
  })();
}

/** Los datos reales, solo lectura, con la misma forma en que los devuelve Supabase. */
async function datos() {
  const e = await curl(PROD + '/sync/estado', auth());
  if (e.status !== 200) throw new NoSePudo('no pude leer los datos de la app (HTTP ' + e.status + ')');
  const lista = JSON.parse(e.body).archivos, filas = [];
  const cola = lista.slice();
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let a; (a = cola.shift());) {
      let r = await curl(PROD + '/sync/archivo?p=' + encodeURIComponent(a.p), auth());
      if (r.status !== 200) r = await curl(PROD + '/sync/archivo?p=' + encodeURIComponent(a.p), auth());
      if (r.status !== 200) throw new NoSePudo('no pude leer ' + a.p + ' (HTTP ' + r.status + ')');
      filas.push({ key: a.p, value: r.body.toString('utf8'), updated_at: a.updated_at });
    }
  }));
  return filas;
}
const auth = () => process.env.SYNC_TOKEN ? ['-H', 'Authorization: Bearer ' + process.env.SYNC_TOKEN] : [];

const _api = {};
async function atender(route, { html, archivos }, filas, rotas) {
  const req = route.request(), u = new URL(req.url());
  const json = (o, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: JSON.stringify(o) });
  if (req.method() !== 'GET') return json({ ok: true });
  if (u.origin === ORIGEN) {
    if (u.pathname === '/' || u.pathname === '/index.html') return route.fulfill({ contentType: TIPOS.html, body: html });
    if (u.pathname.startsWith('/api/')) {
      if (u.pathname === '/api/auth/estado') return json({ enforce: false, sesion: null }); // si no, tapa todo el cartel de la clave
      if (!API_LECTURA.test(u.pathname)) return json({});
      const k = u.pathname + u.search, r = await (_api[k] = _api[k] || curl(PROD + k));
      return route.fulfill({ status: r.status || 503, contentType: r.ct || 'application/json', body: r.body });
    }
    const f = path.join(PUBLIC, decodeURIComponent(u.pathname));
    if (f.startsWith(PUBLIC + path.sep) && (!archivos || archivos.has(path.relative(RAIZ, f))) && fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({ contentType: tipo(f), body: fs.readFileSync(f) });
    rotas.add(decodeURIComponent(u.pathname));
    return route.fulfill({ status: 404, body: '' });
  }
  if (/\.supabase\.co$/.test(u.hostname)) {
    if (u.pathname === '/rest/v1/sync_data') {
      const q = u.searchParams.get('key') || '';
      return json(q.startsWith('eq.') ? filas.filter(f => f.key === q.slice(3)) : filas);
    }
    return route.abort(); // fotos subidas por Felipe: viven en Supabase, no en el repo
  }
  if (u.hostname === 'cdn.jsdelivr.net') { const r = await libreria(req.url()); return r ? route.fulfill(r) : route.abort(); }
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    const r = await (_api[u.href] = _api[u.href] || curl(u.href, ['-A', 'Mozilla/5.0 Chrome/130']));
    return r.status === 200 ? route.fulfill({ status: 200, contentType: r.ct, headers: { 'access-control-allow-origin': '*' }, body: r.body }) : route.abort();
  }
  return route.abort();
}

/** Corre adentro de la página: qué se ve mal en lo que está a la vista. */
function mirar() {
  const malas = [], raiz = [...document.querySelectorAll('.section.active')].pop();
  const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  if (!raiz || !visible(raiz)) malas.push('la pestaña no se ve');
  else if (raiz.innerText.trim().length < 15 && !raiz.querySelector('img,svg,canvas')) malas.push('la pestaña está vacía');
  const cartel = document.getElementById('sync-conflict-banner');
  if (cartel) malas.push('sale el cartel rojo: ' + cartel.innerText.trim().replace(/\s+/g, ' ').slice(0, 220));
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const p = n.parentElement;
    if (!p || /^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT)$/.test(p.tagName)) continue;
    const m = n.data.match(/\bundefined\b|\bNaN\b|\[object \w+\]|(?:^|[\s·(])null(?=$|[\s·),.])/);
    if (m && visible(p)) malas.push('se lee «' + m[0].trim() + '» en: ' + n.data.trim().replace(/\s+/g, ' ').slice(0, 70));
  }
  const de = document.documentElement, sobra = de.scrollWidth - de.clientWidth;
  if (sobra > 3) malas.push('la página se va de ancho');
  // Con overflow oculto en la página no hay scroll, pero lo que se pasa queda cortado
  const cortado = raiz && [...raiz.querySelectorAll('*')].find(e => {
    if (!visible(e) || e.getBoundingClientRect().right <= innerWidth + 3) return false;
    for (let p = e; p && p !== raiz.parentElement; p = p.parentElement) { // de la sección para afuera es el marco de la página
      const c = getComputedStyle(p);
      if ((p !== e && c.overflowX !== 'visible') || c.position === 'fixed') return false;
    }
    return true;
  });
  if (cortado) malas.push('se corta a la derecha: ' + (cortado.innerText || cortado.className || cortado.tagName).toString().trim().replace(/\s+/g, ' ').slice(0, 50));
  return [...new Set(malas)];
}

/** Recorre la app. `solo`: nombres de los pasos a repetir (sin eso, todos). */
async function probar(browser, version, filas, carpeta, solo) {
  const fallas = [], capturas = [], html = version.html;
  await Promise.all([['compu', 1440, 900, 1], ['compu', 1440, 900, 2], ['celu', 390, 844, 1], ['nuevo', 390, 844, 1], ['atrasado', 1440, 900, 1]].map(async ([vista, ancho, alto, parte]) => {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, isMobile: ancho < 600, hasTouch: ancho < 600, locale: 'es-UY', timezoneId: 'America/Montevideo', serviceWorkers: 'block' });
    const rotas = new Set(), errores = new Set(), problemas = []; let n = 0;
    await ctx.routeWebSocket(/.*/, () => {});
    await ctx.route('**/*', r => atender(r, version, filas, rotas).catch(e => { if (e instanceof NoSePudo) problemas.push(e); return r.abort().catch(() => {}); }));
    // Como el dispositivo de Felipe: datos ya bajados y migración de estadísticas ya hecha.
    // La vista «atrasado» es ese mismo dispositivo cuando otro cargó un club en el medio: tampoco puede salir el cartel rojo.
    // La vista «nuevo» es el caso contrario: un celu que abre la app por primera vez, sin nada guardado.
    const mig = (html.match(/stor\.get\(_statsMigV,''\)!=='(\w+)'/) || [])[1];
    const previos = filas.filter(f => !/^auf4_(lastTab|viewstate)$/.test(f.key)).map(f => [f.key, f.value]).concat(mig ? [['auf4_statsmigv', JSON.stringify(mig)]] : []).concat([['_bc_pull_full', String(Date.now())]]);
    if (vista === 'atrasado') {
      const c = previos.find(x => x[0] === 'auf4_juv_club'), o = c ? JSON.parse(c[1]) : {};
      delete o[Object.keys(o).pop()]; if (c) c[1] = JSON.stringify(o);
    }
    if (vista !== 'nuevo') await ctx.addInitScript(ps => { if (!localStorage.length) ps.forEach(([k, v]) => localStorage.setItem(k, v)); }, previos);
    const page = await ctx.newPage();
    page.on('pageerror', e => errores.add(String(e.message || e).split('\n')[0].slice(0, 200)));
    if (process.env.VERIFY_DEBUG) page.on('console', m => console.log(vista, m.type(), m.text().slice(0, 200)));
    page.on('dialog', d => d.dismiss().catch(() => {}));
    const paso = async (nombre, accion, espera = 350) => {
      if (SOLO && !nombre.toLowerCase().includes(SOLO.toLowerCase()) && nombre !== 'Inicio') return;
      if (solo && !solo.has(vista + ' · ' + nombre) && nombre !== 'Inicio') return;
      errores.clear(); rotas.clear(); n++;
      const poner = t => fallas.push(vista + ' · ' + nombre + ': ' + t);
      try { if (accion) await accion(); } catch (e) { poner('no abre (' + String(e.message).split('\n')[0].replace('page.evaluate: ', '').slice(0, 160) + ')'); }
      await page.waitForTimeout(espera);
      try { (await page.evaluate(mirar)).forEach(poner); } catch (e) { poner('la página se colgó'); }
      errores.forEach(e => poner('error de JavaScript: ' + e));
      rotas.forEach(r => poner('falta el archivo ' + r));
      const f = path.join(carpeta, vista + parte + '-' + String(n).padStart(2, '0') + '-' + nombre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-') + '.jpg');
      await page.screenshot({ path: f, type: 'jpeg', quality: 70 }).catch(() => {});
      if (nombre !== 'Inicio' || parte === 1) capturas.push(f);
    };
    await paso('Inicio', async () => {
      await page.goto(ORIGEN + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window._inicioListo === true, null, { timeout: 30000 });
    }, 3500);
    if (problemas.length) throw problemas[0];
    if (process.env.VERIFY_DEBUG) console.log(vista, fallas, [...errores]);
    if (fallas.some(f => f.startsWith(vista) && /no abre/.test(f))) { await ctx.close(); return; } // sin Inicio no hay nada más que recorrer
    try {
    const estilos = await page.evaluate(async () => { await document.fonts.ready; return { iconos: [...document.fonts].some(f => /tabler/i.test(f.family) && f.status === 'loaded'), nav: getComputedStyle(document.querySelector('.nav-l0') || document.body).display }; });
    if (!estilos.iconos) fallas.push(vista + ' · Inicio: no cargaron los íconos');

    if (vista === 'compu') {
      if (estilos.nav !== 'flex') fallas.push('compu · Inicio: no se aplicó la hoja de estilos');
      const t = await page.evaluate(() => ({
        torneos: Object.entries(TOURNAMENTS).map(([id, c]) => ({ id, nombre: document.querySelector('.nav-t-pill[data-tournament="' + id + '"]')?.textContent.trim() || id, tabs: c.tabs.map(x => [x.id, x.label]) })),
        sueltas: [...document.querySelectorAll('#nav-l1 .nav-l1-btn[data-tab], .nav-l0-global[data-tab]')].map(b => [b.dataset.tab, b.textContent.trim()]),
        secciones: [...document.querySelectorAll('.nav-l0-section')].map(b => [b.dataset.section, b.textContent.trim()]).filter(x => !['inicio', 'mayor'].includes(x[0])),
        juv: Object.entries(JUVENILES).map(([k, d]) => [k, d.label]),
      }));
      if (parte === 1) {
      for (const [id, n] of t.secciones) await paso(n, () => page.evaluate(s => showSection(s), id));
      for (const [k, n] of t.juv) await paso('Juveniles ' + n, () => page.evaluate(c => { showSection('juveniles'); window._setJuvCat(c); }, k));
      for (const [f, n] of [['juvnav-jugadores', 'Jugadores'], ['juvnav-ct', 'Técnicos'], ['juvnav-stats', 'Stats']]) await paso('Juveniles ' + n, () => page.evaluate(async x => {
        showSection('juveniles'); window._setJuvCat('sub20');
        const ver = () => document.querySelector('.section.active').innerText.slice(0, 200), otro = x === 'juvnav-jugadores' ? 'juvnav-ct' : 'juvnav-jugadores';
        document.getElementById(otro).click(); await new Promise(r => setTimeout(r, 250));
        const antes = ver(); document.getElementById(x).click(); await new Promise(r => setTimeout(r, 250));
        if (ver() === antes) throw new Error('el botón no hace nada viniendo de ' + document.getElementById(otro).textContent.trim());
      }, f));
      } else {
      for (const to of t.torneos) for (const [id, n] of to.tabs) await paso(to.nombre + ' ' + n, () => page.evaluate(([a, b]) => { if (window._activeTournament !== a) showTournament(a); showTab(b); }, [to.id, id]));
      for (const [id, n] of t.sueltas) await paso(n, () => page.evaluate(s => showTab(s), id));
      await paso('Ficha de la Mayor', () => page.evaluate(() => { showTab('jugadores'); showJugador('Federico Valverde'); }), 700);
      }
    } else if (vista === 'celu') {
      for (const [id, n] of [['buscar', 'Buscar'], ['stats', 'Stats'], ['noticias', 'Noticias']]) await paso(n, () => page.evaluate(s => _mobSimpleGo(s), id));
      // El ranking y la ficha tienen que decir lo mismo (Valverde salía con 76 y 78, 24/12/2026)
      if (!solo || solo.has('celu · Stats')) (await page.evaluate(() => {
        _mobSimpleGo('stats');
        return [...document.querySelectorAll('#mob-stats-body [onclick^="showJugador("]')].map(e => {
          const nom = e.getAttribute('onclick').match(/showJugador\('(.*)'\)/)[1].replace(/\\'/g, "'"), pj = +(e.innerText.match(/(\d+) PJ/) || [])[1], t = JUGADORES[nom]?.total;
          return t && t.pj != null && t.pj !== pj ? nom + ' tiene ' + pj + ' PJ y su ficha ' + t.pj : '';
        }).filter(Boolean).slice(0, 5);
      })).forEach(x => fallas.push('celu · Stats: ' + x));
      const cats = await page.evaluate(() => Object.entries(JUVENILES).map(([k, d]) => [k, d.label]));
      for (const [k, n] of cats) await paso('Plantel ' + n, () => page.evaluate(c => { _mobSimpleGo('buscar'); _mobBuscarRoster(c); }, k));
      await paso('Ficha de la Mayor', () => page.evaluate(() => showJugador('Federico Valverde')), 700);
    }
    } catch (e) { // la app abrió a medias: es una falla de la app, nunca «no se pudo probar»
      if (!browser.isConnected()) throw e;
      fallas.push(vista + ' · Inicio: la app quedó a medias (' + String(e.message).split('\n')[0].replace('page.evaluate: ', '').slice(0, 160) + ')');
    }
    await ctx.close();
  }));
  return { fallas: [...new Set(fallas)], capturas, pestanas: capturas.length };
}

(async () => {
  let pw;
  try { pw = require('playwright'); } catch (_) { throw new NoSePudo('acá no está instalado Playwright'); }
  const git = (...a) => execFileSync('git', a, { cwd: RAIZ, encoding: 'utf8', maxBuffer: 64 << 20 });
  // De un commit cuentan solo los archivos que están en él: así salta la foto que quedó sin agregar.
  const deCommit = ref => ({ html: git('show', ref + ':public/index.html'), archivos: new Set(git('ls-tree', '-r', '-z', '--name-only', ref, 'public').split('\0')) });
  const version = arg('punta') ? deCommit(arg('punta')) : { html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8') };
  fs.mkdirSync(FOTOS, { recursive: true });
  const filas = await datos();
  const browser = await pw.chromium.launch();
  try {
    const r = await probar(browser, version, filas, FOTOS);
    let nuevas = r.fallas, viejas = [], sueltas = [];
    if (r.fallas.length) {
      // Segunda vuelta, solo de lo que falló: en esta versión (¿se repite?) y en la anterior (¿ya estaba?)
      const pasos = new Set(r.fallas.map(f => f.split(': ')[0]));
      const otra = async (v, d) => { d = path.join(FOTOS, d); fs.mkdirSync(d, { recursive: true }); return new Set((await probar(browser, v, filas, d, pasos)).fallas); };
      const [rep, antes] = await Promise.all([otra(version, 'repeticion'), arg('contra') ? otra(deCommit(arg('contra')), 'antes') : new Set()]);
      viejas = r.fallas.filter(f => antes.has(f));
      sueltas = r.fallas.filter(f => !antes.has(f) && !rep.has(f));
      nuevas = r.fallas.filter(f => !antes.has(f) && rep.has(f));
    }
    if (sueltas.length) { console.log('Falló una vez y no se repitió (no frena, mirar):'); sueltas.forEach(f => console.log(' - ' + f)); }
    if (viejas.length) { console.log('Ya estaba así antes de este cambio (no frena, avisar a Felipe):'); viejas.forEach(f => console.log(' - ' + f)); }
    if (nuevas.length) { console.log('\nPRUEBA DE LA APP: FALLA'); nuevas.forEach(f => console.log(' - ' + f)); }
    else console.log('Prueba de la app: OK (' + r.pestanas + ' pantallas, compu y celu)');
    console.log('Capturas: ' + FOTOS);
    process.exitCode = nuevas.length ? 1 : 0;
  } finally { await browser.close(); }
})().catch(e => {
  if (e instanceof NoSePudo) { console.log('PRUEBA DE LA APP: NO SE PUDO HACER (' + e.message + ')'); process.exitCode = 3; }
  else { console.error('La prueba misma falló:', e); process.exitCode = 3; }
});
