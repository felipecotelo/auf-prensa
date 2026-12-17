# API de sync: datos de la app sin la Mac (17/12/2026)

Los hilos de Claude leen y escriben claves `auf4_*` de Supabase por el servidor de Railway, sin el Chrome de la Mac.
Código: `sync-api.js` (servidor) y `scripts/nube.py` (cliente).

## Endpoints (header `Authorization: Bearer <SYNC_TOKEN>`)
- `GET /sync/estado`: claves con sha256, bytes y `updated_at`.
- `GET /sync/archivo?p=<clave>`: el valor tal cual (header `X-Sha256`).
- `PUT /sync/archivo?p=<clave>&base=<sha>`: escribe solo si el servidor sigue en `<sha>` (si no, 409 y no toca nada). `base=nuevo` crea. Rechaza JSON roto. Pone `updated_at` (lo ven las pestañas abiertas).
- `GET /sync/respaldos` y `GET /sync/respaldo?d=AAAA-MM-DD&p=<clave>`: respaldos por día de Montevideo (los `_syncbackup_*` de siempre; mínimo uno por día y nunca se podan los de los últimos 30 días).
- Rutas permitidas: solo `auf4_*` (sin `..`, sin ocultos, sin `_syncbackup_*` ni `srv_*`). `auf4_links` es solo lectura. 10 intentos fallidos por IP → 429 durante 15 min. Sin `SYNC_TOKEN` (24+ caracteres) la API queda apagada (503).

## Puesta en marcha (Felipe)
1. Railway → servicio de Base Celeste → Variables → `SYNC_TOKEN` = el resultado de `openssl rand -hex 32` en la Terminal. No hace falta volumen ni contraseña nueva: los datos ya viven en Supabase.
2. Claude → Project settings → Cloud environment → engranaje: en Network access agregar `baseceleste.up.railway.app` a Allowed domains; en Network secrets, para ese dominio, el header `Authorization` con valor `Bearer <SYNC_TOKEN>`. El token nunca va al chat ni al repo.

## Uso desde un hilo
```
python3 scripts/nube.py estado sub20
python3 scripts/nube.py bajar auf4_amist_juv_sub20_2025-2027   # → nube/<clave>.json + respaldo en backups/
# editar nube/<clave>.json
python3 scripts/nube.py subir auf4_amist_juv_sub20_2025-2027   # 409 = alguien cambió: volver a bajar
```
`subir` no manda JSON roto ni quita ítems con `id` de un array (para forzarlo, `--permitir-quitar`). `nube/` está en `.gitignore`.
