# Escritura protegida: cómo activarla

Desde este cambio, la app escribe **solo a través del servidor** (Railway), y el servidor exige una sesión:

- **Vos (dueño):** clave de edición, una vez por dispositivo. Dura 180 días.
- **Links restringidos con contraseña:** la contraseña se verifica también en el servidor y el link tiene que seguir vivo en «Links». Dura 12 horas.
- **Links de solo lectura y links sin contraseña:** ven todo y no pueden guardar.

Hasta que cargues las variables del paso 2, todo funciona igual que antes. Por eso podés mergear sin miedo.

## Pasos (en este orden)

1. **Mergear el PR.** Railway redeploya solo. No cambia nada todavía.
2. **Railway → servicio → Variables**, agregá estas tres:
   - `SUPABASE_SERVICE_KEY`: en Supabase → Project Settings → API Keys, la clave **secreta** (`sb_secret_…` o la `service_role`). Nunca la pegues en la app ni en el repo.
   - `AUTH_SECRET`: un texto largo al azar. En la Terminal: `openssl rand -hex 32`.
   - `OWNER_KEY`: tu clave de edición. Elegí una que no uses en otro lado.
3. **Abrí la app en cada dispositivo** (Mac, celular, iPad) y poné la clave cuando la pida.
4. **Supabase → SQL Editor.** Primero mirá qué políticas hay:
   ```sql
   select policyname, cmd, roles from pg_policies where schemaname = 'public'  and tablename = 'sync_data';
   select policyname, cmd, roles from pg_policies where schemaname = 'storage' and tablename = 'objects';
   ```
   Borrá las de `INSERT`, `UPDATE`, `DELETE` o `ALL` que apliquen a `anon` o `public` (en `storage.objects`, solo las del bucket `auf-fotos`):
   ```sql
   drop policy "NOMBRE_DE_LA_POLITICA" on public.sync_data;
   drop policy "NOMBRE_DE_LA_POLITICA" on storage.objects;
   ```
   Asegurate de que la lectura siga abierta:
   ```sql
   alter table public.sync_data enable row level security;
   create policy "lectura publica" on public.sync_data for select to anon, authenticated using (true);
   ```
   (Si ya existe una política de `SELECT` para todos, ese `create` no hace falta.)
5. **Probá:** cambiá algo chico en la app y recargá. Tiene que seguir ahí. En una ventana privada, sin la clave, el cambio no se tiene que guardar.

## Si algo sale mal

- **Volver atrás rápido:** borrá `OWNER_KEY` en Railway. El servidor vuelve al modo abierto. Si ya hiciste el paso 4, volvé a crear la política de escritura que borraste.
- **Una pestaña vieja tira error al guardar:** recargala, porque tenía el código anterior.

## Qué queda abierto (a propósito)

- **La lectura:** cualquiera con la URL puede leer los datos de `sync_data`. Cerrar eso es otro trabajo: implica login para ver.
- **Las fotos:** siguen siendo públicas por URL.
