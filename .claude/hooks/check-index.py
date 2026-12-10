#!/usr/bin/env python3
"""Hook PostToolUse (Edit/Write) de Base Celeste: avisa al toque si public/index.html quedó con `{{`
(llaves dobles de un script Python que rompieron toda la hoja de estilos una vez)."""
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)
ruta = (data.get("tool_input") or {}).get("file_path") or ""
if not ruta.endswith("public/index.html"):
    sys.exit(0)
try:
    with open(ruta, encoding="utf-8") as f:
        n = f.read().count("{{")
except Exception:
    sys.exit(0)
if n:
    sys.stderr.write("Ojo: public/index.html tiene %d `{{`. Casi seguro es CSS/JS roto (llaves dobles). Corregilo antes de seguir.\n" % n)
    sys.exit(2)
sys.exit(0)
