#!/usr/bin/env python3
"""Chequeo automático antes de cada push de Base Celeste (corre solo desde .githooks/pre-push).

Cada regla sale de un error que ya pasó (ver CLAUDE.md):
1. Borrados en public/   -> un add masivo borró 321 fotos y escudos de producción.
2. `{{` en public/index.html -> llaves dobles de un script Python rompieron toda la hoja de estilos.
3. JS que no compila (scripts inline de index.html y los .js del servidor) -> la app entera queda en blanco.
4. Secretos o teléfonos en el código -> el repo es público (service_role, sb_secret_, OWNER_KEY/AUTH_SECRET con valor, celulares).
5. «la nueva piel» -> frase prohibida para camisetas.
6. Horas «10:00h» o `hora+'h'` a mano en lo que se agrega -> en punto va «10h» (Felipe, 14/12/2026): usar _hFmt/_hTxt.
7. Emojis en lo que se agrega a public/index.html -> van íconos de Tabler (Felipe, 21/12/2026). Banderas y ✓ ✕ ✗ ★ ✎ sí.
8. Mismo tmId en dos nombres distintos -> a un sub-15 le quedaron meses la fecha y la foto de Juan Martín Rodríguez, de la Mayor (22/12/2026).

Uso manual: python3 scripts/chequeo-push.py [base]   (base por defecto: origin/main)
Borrado a propósito en public/ (con ok de Felipe): AUF_OK_BORRAR=1 git push ...
Compatible con Python 3.9 (Mac). Sale con 1 si algo falla.
"""
import base64, json, os, re, shutil, subprocess, sys, tempfile

RAIZ = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip() or "."
os.chdir(RAIZ)
CERO = "0" * 40
errores, avisos = [], []
TM_MISMA_PERSONA = {"400677"}  # Nicolás Roberto Fernández: misma persona con y sin primer nombre


def git(*a):
    return subprocess.run(["git"] + list(a), capture_output=True, text=True).stdout


def rangos():
    """Pares (base, punta) a revisar. Desde el hook llegan por stdin; a mano, base..HEAD."""
    pares = []
    if len(sys.argv) < 2 and not sys.stdin.isatty():
        for linea in sys.stdin.read().splitlines():
            p = linea.split()
            if len(p) != 4 or p[1] == CERO:
                continue  # borrar una rama remota: nada que revisar
            base = p[3]
            if base == CERO or not git("cat-file", "-t", base).strip():
                base = git("merge-base", p[1], "origin/main").strip() or (p[1] + "~1")
            pares.append((base, p[1]))
    if not pares:
        base = sys.argv[1] if len(sys.argv) > 1 else "origin/main"
        pares.append((git("merge-base", "HEAD", base).strip() or base, "HEAD"))
    return pares


def archivo_en(punta, ruta):
    return subprocess.run(["git", "show", "%s:%s" % (punta, ruta)], capture_output=True, text=True).stdout


def lineas_agregadas(base, punta):
    out, ruta = [], ""
    for l in git("diff", "-U0", base, punta).splitlines():
        if l.startswith("+++ "):
            ruta = l[6:] if l.startswith("+++ b/") else ""
        elif l.startswith("+") and ruta:
            out.append((ruta, l[1:]))
    return out


# Emojis a color. Quedan afuera las banderas (1F1E6-1F1FF y 1F3F4) y los signos de texto (✓ ✕ ✗ ★ ☆ ✎ ▶ flechas).
EMOJI = re.compile("[\U0001F000-\U0001F1E5\U0001F200-\U0001F3F3\U0001F3F5-\U0001FAFF\u231A\u231B\u23E9-\u23FA\u2600-\u2604\u2611-\u2615"
                   "\u2693-\u26FD\u2702\u2705-\u270D\u270F\u2714\u2716\u2728\u2744\u274C-\u2757\u2764\u2795-\u2797\u2B05-\u2B07\u2B1B-\u2B55]|[\u2190-\u2BFF]\uFE0F")


def jwt_service_role(texto):
    for tok in re.findall(r"eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+", texto):
        try:
            datos = json.loads(base64.urlsafe_b64decode(tok + "=" * (-len(tok) % 4)))
            if datos.get("role") == "service_role":
                return True
        except Exception:
            pass
    return False


def chequear_js(punta, cambiados):
    """Compila cada <script> inline de index.html y los .js de la raíz que cambiaron."""
    piezas = []
    if "public/index.html" in cambiados:
        html = archivo_en(punta, "public/index.html")
        for i, m in enumerate(re.finditer(r"<script(?![^>]*\bsrc=)(?![^>]*(?:text/plain|application/(?:ld\+)?json))[^>]*>(.*?)</script>", html, re.S)):
            piezas.append(("index.html script #%d" % i, m.group(1)))
    for ruta in cambiados:
        if ruta.endswith(".js") and "/" not in ruta:
            piezas.append((ruta, archivo_en(punta, ruta)))
    if not piezas:
        return
    node = shutil.which("node")
    osa = shutil.which("osascript")
    if not node and not osa:
        avisos.append("no hay node ni osascript: no pude compilar el JS (revisalo en el navegador).")
        return
    tmp = tempfile.mkdtemp(prefix="auf-chequeo-")
    try:
        for n, (nombre, codigo) in enumerate(piezas):
            f = os.path.join(tmp, "p%d.js" % n)
            with open(f, "w", encoding="utf-8") as h:
                h.write(codigo)
            if node:
                # server.js y compañía son CommonJS; los scripts del navegador se compilan como función
                envuelto = os.path.join(tmp, "w%d.js" % n)
                with open(envuelto, "w", encoding="utf-8") as h:
                    h.write("try{new Function(require('fs').readFileSync(%r,'utf8'))}catch(e){console.log(e.message);process.exit(1)}" % f)
                r = subprocess.run([node, envuelto], capture_output=True, text=True)
            else:
                js = "ObjC.import('Foundation');function run(){var s=$.NSString.stringWithContentsOfFileEncodingError(%r,4,null).js;try{new Function(s);return 'OK'}catch(e){return 'ERR '+e}}" % f
                r = subprocess.run([osa, "-l", "JavaScript", "-e", js], capture_output=True, text=True)
                r.returncode = 0 if r.stdout.strip() == "OK" else 1
            if r.returncode:
                errores.append("JS que no compila en %s: %s" % (nombre, (r.stdout or r.stderr).strip()[:200]))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


for base, punta in rangos():
    cambiados = [c for c in git("diff", "--name-only", "--diff-filter=d", base, punta).splitlines() if c]

    # 1. Borrados en public/
    borrados = [c for c in git("diff", "--name-only", "--diff-filter=D", base, punta).splitlines() if c.startswith("public/")]
    if borrados and os.environ.get("AUF_OK_BORRAR") != "1":
        errores.append("borra %d archivo(s) de public/ (%s). Si Felipe lo pidió: AUF_OK_BORRAR=1 git push"
                       % (len(borrados), ", ".join(borrados[:3]) + ("…" if len(borrados) > 3 else "")))

    # 2. Llaves dobles
    if "public/index.html" in cambiados:
        n = archivo_en(punta, "public/index.html").count("{{")
        if n:
            errores.append("public/index.html tiene %d `{{` (CSS/JS roto por llaves dobles)." % n)

        # 8. Un id de Transfermarkt es de una sola persona
        por_id = {}
        for o in re.findall(r"\{[^{}]*?nom: *'[^{}]*\}", archivo_en(punta, "public/index.html")):
            nom, tm = re.search(r"nom: *'((?:[^'\\]|\\.)*)'", o), re.search(r"\btmId: *(\d+)", o)
            if nom and tm:
                por_id.setdefault(tm.group(1), set()).add(nom.group(1))
        for tm, noms in sorted(por_id.items()):
            if len(noms) > 1 and tm not in TM_MISMA_PERSONA:
                errores.append("tmId %s en dos nombres (%s): o es un homónimo con datos ajenos, o falta unificar el nombre." % (tm, ", ".join(sorted(noms))))

    # 3. JS que compile
    chequear_js(punta, cambiados)

    # 4 y 5. Lo que se agrega
    for ruta, l in lineas_agregadas(base, punta):
        if ruta.startswith(("backups/", ".claude/")) or ruta in ("CLAUDE.md", "scripts/chequeo-push.py"):
            continue  # las reglas mismas nombran lo prohibido
        if jwt_service_role(l) or re.search(r"sb_secret_\w{10,}", l):
            errores.append("%s: clave secreta de Supabase en el código (el repo es público)." % ruta)
        if re.search(r"\b(OWNER_KEY|AUTH_SECRET|SUPABASE_SERVICE_KEY)\s*[:=]\s*['\"][^'\"]{12,}['\"]", l):
            errores.append("%s: %s con valor escrito en el código (va solo en Railway)." % (ruta, re.search(r"OWNER_KEY|AUTH_SECRET|SUPABASE_SERVICE_KEY", l).group(0)))
        if re.search(r"(\+?598[\s.-]?)?\b09\d[\s.-]?\d{3}[\s.-]?\d{3}\b|\+598[\s.-]?9\d[\s.-]?\d{3}[\s.-]?\d{3}", l):
            errores.append("%s: parece un celular (los teléfonos no van en el código, el repo es público): %s" % (ruta, l.strip()[:80]))
        if re.search(r"nueva piel", l, re.I):
            errores.append("%s: «la nueva piel» está prohibida para camisetas." % ruta)
        # En index.html no van emojis; sí en comentarios, posteos citados y mensajes para copiar a WhatsApp
        if ruta == "public/index.html" and EMOJI.search(l) and not re.match(r"\s*(//|/\*|\*)", l) and not re.search(r"instagram\.com/|_waMsgKey|waMarkdown", l):
            errores.append("%s: emoji %s en la app (va un ícono de Tabler, «ti ti-…»): %s" % (ruta, EMOJI.search(l).group(0), l.strip()[:80]))
        if ruta.startswith("public/") or ruta.endswith(".js"):
            cod = "" if l.lstrip().startswith("//") else l
            if re.search(r"(?<![\d:])\d{1,2}:00h", cod) or re.search(r"\bhora\w*\s*\+\s*['\"]h", cod, re.I):
                errores.append("%s: hora en punto como «10:00h» o `hora+'h'` a mano (va «10h»: usar _hFmt/_hTxt): %s" % (ruta, l.strip()[:80]))

for a in avisos:
    print("Aviso: " + a)
if errores:
    print("\nCHEQUEO ANTES DE PUSH: FALLA")
    for e in dict.fromkeys(errores):
        print(" - " + e)
    print("\nCorregilo y volvé a pushear. (No saltear con --no-verify.)")
    sys.exit(1)
print("Chequeo antes de push: OK")
