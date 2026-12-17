#!/usr/bin/env python3
"""Cliente de la API de sync de Base Celeste para los hilos de Claude (17/12/2026).

Lee y escribe claves auf4_* de la app sin el Chrome de la Mac. El token NO va acá:
lo agrega la red del entorno de Claude (Network secrets → Authorization: Bearer ...).
Para pruebas locales se puede pasar SYNC_TOKEN por variable de entorno.

Uso:
  python3 scripts/nube.py estado [filtro]
  python3 scripts/nube.py bajar <clave>            → nube/<clave>.json (+ respaldo en backups/)
  python3 scripts/nube.py subir <clave> [--permitir-quitar]
  python3 scripts/nube.py respaldos
  python3 scripts/nube.py respaldo <AAAA-MM-DD> <clave>   → nube/<clave>.<día>.json

Reglas:
  - bajar guarda la huella (sha256) en nube/.huellas.json; subir la manda como base.
    Si el servidor cambió desde que bajaste → 409: frena y no escribe. Volvé a bajar.
  - Nunca sube un JSON roto.
  - No quita ítems con id de un array (CLAUDE.md: en arrays sincronizados no se quitan
    ítems por id); para forzarlo, --permitir-quitar.
Desde Python: from nube import leer, escribir  →  obj, sha = leer(clave); escribir(clave, obj, sha)
"""
import datetime
import hashlib
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

URL = os.environ.get('NUBE_URL', 'https://baseceleste.up.railway.app').rstrip('/')
DIR = os.environ.get('NUBE_DIR', 'nube')
HUELLAS = os.path.join(DIR, '.huellas.json')


class Conflicto(Exception):
    pass


def _pedir(metodo, ruta, params=None, cuerpo=None):
    url = URL + '/sync/' + ruta
    if params:
        url += '?' + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, method=metodo, data=cuerpo)
    if os.environ.get('SYNC_TOKEN'):
        req.add_header('Authorization', 'Bearer ' + os.environ['SYNC_TOKEN'])
    if cuerpo is not None:
        req.add_header('Content-Type', 'text/plain; charset=utf-8')
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def _error(status, body):
    try:
        msg = json.loads(body).get('error', '')
    except Exception:
        msg = body[:200].decode('utf8', 'replace')
    return f'HTTP {status}: {msg}'


def _huellas():
    try:
        with open(HUELLAS, encoding='utf8') as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def _guardar_huella(clave, sha):
    os.makedirs(DIR, exist_ok=True)
    h = _huellas()
    h[clave] = sha
    tmp = HUELLAS + '.tmp'
    with open(tmp, 'w', encoding='utf8') as f:
        json.dump(h, f, indent=1)
    os.replace(tmp, HUELLAS)


def estado():
    st, _, body = _pedir('GET', 'estado')
    if st != 200:
        raise RuntimeError(_error(st, body))
    return json.loads(body)['archivos']


def leer_texto(clave):
    st, hd, body = _pedir('GET', 'archivo', {'p': clave})
    if st != 200:
        raise RuntimeError(_error(st, body))
    texto = body.decode('utf8')
    sha = hashlib.sha256(body).hexdigest()
    if hd.get('X-Sha256') and hd['X-Sha256'] != sha:
        raise RuntimeError('La huella no coincide con lo recibido (descarga cortada?)')
    return texto, sha


def leer(clave):
    """Devuelve (objeto, sha). Guarda la huella para el próximo escribir."""
    texto, sha = leer_texto(clave)
    _guardar_huella(clave, sha)
    return json.loads(texto), sha


def _ids(x):
    if isinstance(x, list):
        return {str(i['id']) for i in x if isinstance(i, dict) and 'id' in i}
    return set()


def escribir(clave, obj, base=None, permitir_quitar=False, base_obj=None):
    """Sube obj si el servidor sigue en `base` (sha). 409 → Conflicto, no escribe."""
    texto = obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    json.loads(texto)  # nunca subir un JSON roto
    base = base or _huellas().get(clave)
    if not base:
        raise RuntimeError(f'No hay huella de {clave}: bajala primero (o base="nuevo" para crearla)')
    if not permitir_quitar and base != 'nuevo':
        viejo = base_obj
        if viejo is None:
            vt, vsha = leer_texto(clave)
            if vsha != base:
                raise Conflicto(f'{clave} cambió en el servidor desde que la bajaste. Volvé a bajarla.')
            viejo = json.loads(vt)
        faltan = _ids(viejo) - _ids(json.loads(texto))
        if faltan:
            raise RuntimeError(f'Se quitarían {len(faltan)} ítems por id ({", ".join(sorted(faltan)[:5])}…). '
                               'En arrays sincronizados no se quitan ítems; si es a propósito, --permitir-quitar.')
    st, _, body = _pedir('PUT', 'archivo', {'p': clave, 'base': base}, texto.encode('utf8'))
    if st == 409:
        raise Conflicto(f'{clave}: {_error(st, body)}. No se escribió nada; volvé a bajarla.')
    if st != 200:
        raise RuntimeError(_error(st, body))
    r = json.loads(body)
    _guardar_huella(clave, r['sha256'])
    return r


def _archivo(clave, sufijo=''):
    return os.path.join(DIR, f'{clave}{sufijo}.json')


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    cmd, args = argv[0], argv[1:]
    if cmd == 'estado':
        filtro = args[0] if args else ''
        for a in estado():
            if filtro in a['p']:
                print(f"{a['p']:<55} {a['sha256'][:12]} {a['bytes']:>9} {a['updated_at']}")
        return 0
    if cmd == 'bajar' and args:
        clave = args[0]
        texto, sha = leer_texto(clave)
        os.makedirs(DIR, exist_ok=True)
        with open(_archivo(clave), 'w', encoding='utf8') as f:
            f.write(texto)
        os.makedirs('backups', exist_ok=True)
        resp = os.path.join('backups', f"{clave}_{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}.json")
        with open(resp, 'w', encoding='utf8') as f:
            f.write(texto)
        _guardar_huella(clave, sha)
        print(f'{clave} → {_archivo(clave)} (sha {sha[:12]}; respaldo {resp})')
        return 0
    if cmd == 'subir' and args:
        clave = args[0]
        with open(_archivo(clave), encoding='utf8') as f:
            texto = f.read()
        try:
            json.loads(texto)
        except ValueError as e:
            print(f'JSON roto en {_archivo(clave)}: {e}. No se sube.', file=sys.stderr)
            return 1
        try:
            r = escribir(clave, texto, permitir_quitar='--permitir-quitar' in args)
        except Conflicto as e:
            print(f'CONFLICTO: {e}', file=sys.stderr)
            return 3
        print(f"{clave} subida (sha {r['sha256'][:12]}{', sin cambios' if r.get('sin_cambios') else ''})")
        return 0
    if cmd == 'respaldos':
        st, _, body = _pedir('GET', 'respaldos')
        if st != 200:
            print(_error(st, body), file=sys.stderr)
            return 1
        for r in json.loads(body)['respaldos']:
            print(f"{r['d']}  último {r['ultimo']}  ({r['copias']} copias)")
        return 0
    if cmd == 'respaldo' and len(args) >= 2:
        d, clave = args[0], args[1]
        st, _, body = _pedir('GET', 'respaldo', {'d': d, 'p': clave})
        if st != 200:
            print(_error(st, body), file=sys.stderr)
            return 1
        os.makedirs(DIR, exist_ok=True)
        with open(_archivo(clave, '.' + d), 'wb') as f:
            f.write(body)
        print(f'{clave} del {d} → {_archivo(clave, "." + d)}')
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except RuntimeError as e:
        print(f'ERROR: {e}', file=sys.stderr)
        sys.exit(1)
