#!/usr/bin/env python3
"""Hook PreToolUse (Bash) de Base Celeste: frena comandos git peligrosos.

Reglas del CLAUDE.md que hace cumplir:
- Nunca `git add -A` / `git add .` / `git add public` (un add masivo borró 321 fotos).
- Nunca `git commit -a` (mete borrados de archivos sin mirarlos).
- Nunca `git push --force` a main.
- Antes de commit/push: nada de archivos borrados en public/ y nada de `{{` en public/index.html.
Para borrar algo de public/ a propósito (con ok de Felipe): poner AUF_OK_BORRAR=1 en el comando.
Exit 2 = bloquea y le devuelve el motivo a Claude. Compatible con Python 3.9 (Mac).
"""
import json, re, shlex, subprocess, sys

def bloquear(msg):
    sys.stderr.write("BLOQUEADO por hook de Base Celeste: " + msg + "\n")
    sys.exit(2)

def git(*args):
    try:
        return subprocess.run(["git"] + list(args), capture_output=True, text=True, timeout=15).stdout
    except Exception:
        return ""

try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)
cmd = (data.get("tool_input") or {}).get("command") or ""
if "git" not in cmd:
    sys.exit(0)
ok_borrar = "AUF_OK_BORRAR=1" in cmd

for parte in re.split(r"&&|\|\||;|\||\n", cmd):
    try:
        t = shlex.split(parte)
    except ValueError:
        t = parte.split()
    if "git" not in t:
        continue
    t = t[t.index("git") + 1:]
    # saltar opciones globales tipo `git -C dir`
    while t and t[0].startswith("-"):
        t = t[2:] if t[0] in ("-C", "-c") else t[1:]
    if not t:
        continue
    sub, args = t[0], t[1:]

    if sub == "add":
        malos = {"-A", "--all", ".", "*", ":/", "public", "public/", "./public", "./public/", "-u", "--update"}
        hit = [a for a in args if a in malos or re.fullmatch(r"-[a-zA-Z]*A[a-zA-Z]*", a)]
        if hit:
            bloquear("`git add %s` es un add masivo. Agregá archivos concretos (ej. `git add public/index.html`) y mirá `git diff --cached --stat`." % " ".join(hit))

    if sub == "commit":
        if any(a == "--all" or re.fullmatch(r"-[a-zA-Z]*a[a-zA-Z]*", a) for a in args):
            bloquear("`git commit -a` mete cambios y borrados sin mirarlos. Usá `git add <archivo>` y después `git commit`.")
        borrados = [l for l in git("diff", "--cached", "--name-only", "--diff-filter=D").split("\n") if l.startswith("public/")]
        if borrados and not ok_borrar:
            bloquear("el commit borra %d archivo(s) de public/ (%s...). Si es a propósito y Felipe lo pidió, repetí con AUF_OK_BORRAR=1." % (len(borrados), ", ".join(borrados[:3])))
        if "{{" in git("diff", "--cached", "-U0", "--", "public/index.html"):
            bloquear("public/index.html suma `{{`: suele ser CSS roto por un script Python. Revisalo antes de commitear.")

    if sub == "push":
        if any(a in ("-f", "--force") or a.startswith("+") or ":+" in a for a in args):
            bloquear("nada de `git push --force`. Si el push fue rechazado, hacé fetch + merge.")
        git("fetch", "-q", "origin", "main")
        borrados = [l for l in git("diff", "--name-only", "--diff-filter=D", "origin/main...HEAD").split("\n") if l.startswith("public/")]
        if borrados and not ok_borrar:
            bloquear("lo que vas a pushear borra %d archivo(s) de public/ (%s...). Si es a propósito y Felipe lo pidió, repetí con AUF_OK_BORRAR=1." % (len(borrados), ", ".join(borrados[:3])))
sys.exit(0)
