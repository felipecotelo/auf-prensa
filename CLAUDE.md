# AUF Prensa — instrucciones para Claude

App de trabajo de Felipe (prensa de la Selección Uruguaya, AUF). Producción: https://baseceleste.up.railway.app (deploy automático con cada push a `main`). Español rioplatense, respuestas cortas, sin volcar salidas largas.

## Cómo trabajar en el repo
- Siempre `git pull` antes de editar (puede haber cambios de otras sesiones).
- **Cómo se publica (regla única para todas las sesiones, locales o del proyecto, 01/12/2026):** lo que Felipe pide se hace de punta a punta y **directo a `main`, sin PR y sin pedirle que apruebe nada**: probar en local (renderizado), pushear, verificar en producción y, si falla, revertir. No juntar cambios ni posponer. Solo preguntar si hay riesgo real de perder datos o ambigüedad de diseño. Avisar al terminar, corto. Commits con la línea final `Co-Authored-By:` del modelo que corresponda.
- **Nunca `git add -A`** ni `git add public`: un add masivo borró 321 fotos y escudos de producción. Agregar archivos concretos (`git add public/index.html`) y mirar `--stat` antes de pushear.
- **Hooks (10/12/2026):** `.claude/settings.json` frena solo `git add -A`/`.`/`public`, `git commit -a`, `git push --force`, commits o pushes que borren archivos de `public/` y `{{` en `public/index.html`. Si un borrado en `public/` es a propósito y Felipe lo pidió, se repite el comando con `AUF_OK_BORRAR=1`. Nunca desactivar los hooks para pasar.
- **Permisos (Felipe, 15/12/2026):** `.claude/settings.json` trae `permissions.allow` amplio (Bash, edición, web y conectores) para que las sesiones locales no pidan permiso a cada paso; siguen los hooks y el `deny` de push --force, add -A, commit -a, `git reset --hard`, `rm -rf` y lectura de `.env` (estos tres, Felipe 18/12/2026). No sacarlo.
- **Chequeo antes de cada push (12/12/2026):** `.githooks/pre-push` corre solo `scripts/chequeo-push.py` (el SessionStart de `.claude/settings.json` activa `core.hooksPath .githooks`; en un clon nuevo sin Claude, correr `git config core.hooksPath .githooks`). Frena: borrados en `public/`, `{{` en `public/index.html`, JS que no compila (scripts inline de `index.html` y los `.js` del servidor), claves secretas o celulares en el código y «la nueva piel». Nunca saltearlo con `--no-verify`. A mano: `python3 scripts/chequeo-push.py`.
- **Prueba de la app (Felipe, 23/12/2026):** `scripts/verify.js` abre Base Celeste con los datos reales (solo lectura), recorre todas las pestañas en compu y celu y frena si algo se ve roto. Corre solo en cada push a `main` que toca `public/index.html` y se usa a mano después de cada cambio (skill `verify`). Lo que «ya estaba así antes» no frena: se le avisa a Felipe. En la Mac no hay Node: ahí solo avisa que no se probó, y hay que mirar la app en el navegador.
- **Cómo trabaja Claude (Felipe, 12/12/2026):**
  - Decir qué está suponiendo antes de hacer algo que se puede leer de más de una forma (y si la duda cambia el resultado, preguntar).
  - Borrar solo lo que el propio cambio dejó sin usar (funciones, variables, estilos). Lo viejo que parece muerto se avisa, no se borra.
  - Todo error que se repite se convierte en un chequeo automático en `scripts/chequeo-push.py`, no solo en una regla escrita acá.
- Código: casi todo en `public/index.html` (JS/CSS/datos en un solo archivo), más `server.js` y `fifa-sync.js`.
- Al insertar CSS con scripts Python, ojo con las llaves dobles `{{ }}` en strings que no son f-string: rompieron toda la hoja de estilos una vez. Revisar CSS además de JS.
- Probar en local antes de pushear: `python3 -m http.server 3012 --directory public` y abrir `localhost:3012/index.html`. Todo cambio visual se mira renderizado (captura), no alcanza con «se ve bien por el código».

## Datos (Supabase `sync_data`)
- La app sincroniza claves `auf4_*` en Supabase (`sync_data`, `key`/`value` como string JSON).
- Escritura: mientras la protección de escritura no esté activa (sin `OWNER_KEY` en Railway), se puede escribir con la clave pública de `server.js` (`SB_ANON_KEY`). **Cuando esté activa, la clave pública ya no escribe:** todo pasa por el servidor (`/api/sb/sync` con la sesión del dueño). Ver `docs/seguridad-escritura.md`. Las claves secretas (`SUPABASE_SERVICE_KEY`, `AUTH_SECRET`, `OWNER_KEY`) viven solo en Railway: nunca en el repo ni en el chat.
- **Hilos sin la Mac (Felipe, 17/12/2026):** para leer o escribir datos de la app, los hilos usan `scripts/nube.py` (API `/sync` del servidor con `SYNC_TOKEN`, ver `docs/sync-api.md`), no el Chrome con la sesión de dueño. `subir` manda la huella de lo que se bajó: si da 409 (conflicto), volver a bajar y rehacer el cambio, nunca forzar.
- **Antes de escribir a mano: respaldo** de la clave en `backups/` y, después, comparar lo que quedó en el servidor con lo esperado.
- Escribir con `curl` POST `?on_conflict=key` + `Prefer: resolution=merge-duplicates`, usando un archivo temporal **único** creado y borrado en el mismo comando. Nunca reutilizar un temporal genérico (un POST viejo pisó `auf4_recordatorios`).
- **Toda escritura lleva `updated_at` con la hora actual (UTC).** Desde el 1/12/2026 la app, al abrir, baja solo las filas con `updated_at` nuevo (carga completa cada 12 h): una escritura sin `updated_at` no les llega a las pestañas hasta la próxima carga completa.
- En arrays sincronizados (recordatorios, etc.) **nunca quitar ítems por id**: solo agregar, marcar o hacer ajustes; si no, las pestañas abiertas entran en conflicto.
- Nunca mutar datos compartidos con `stor.set` o funciones de la app desde una pestaña de prueba: su localStorage puede estar viejo y pisa el servidor.
- Ningún código automático puede pisar o borrar lo que Felipe cargó a mano. Lo que edita en el cronograma (`auf4_evtxt`) es su versión: leer con `getEvTxt`, nunca sobrescribir.

## Reglas fijas (no negociables)
- **Nunca tocar para atrás:** todo cambio de reglas, formatos o defaults aplica hacia adelante; no modificar partidos, fichas o datos anteriores sin pedido explícito.
- **No inventar datos:** dorsal, club, posición, fecha o convocatoria sin fuente → el campo queda vacío. No crear personas a partir de nombres sueltos.
- **Chequear antes de decir:** verificar con todas las fuentes de la app antes de afirmar un dato.
- **Reutilizar criterios y componentes existentes:** antes de crear una marca, etiqueta o vista nueva, buscar cómo se resolvió un caso parecido y copiar ese patrón. Inventar un formato distinto cada vez rompe la estructura general de la web.
- **Fichas siempre iguales:** un ajuste a una ficha (Mayor, Local o Juveniles) se aplica a las tres.
- **Todo conectado:** un dato confirmado o en vivo se ve igual en todas las pestañas.
- Tocar solo lo pedido; si hay ambigüedad de diseño, preguntar.

## Nombres, clubes y personas
- Con o sin tilde, con o sin segundo nombre: es la misma persona. Unificar a la grafía de la app (manda sobre PDFs oficiales con faltas). Lautaro Muñiz va sin tilde.
- Felipe nombra por apellido o por nombre solo: resolver a la ficha sin preguntar.
- Club: siempre el más reciente en todas las apariciones (incluso convocatorias viejas). Transfermarkt es la referencia. Clubes desde una base única (`CLUBES_DB`, nombre corto + bandera); club nuevo → preguntar.
- **Homónimos que no se unifican: Juan Rodríguez** (confirmado por Felipe, 22/12/2026: «es OTRO y no tenemos foto suya»). **Juan Martín Rodríguez** es el de la Mayor (30/05/2005, Cagliari, TM 1228231). **Juan Rodríguez** es un chico de Nacional, sub-15 2026: ficha aparte, sin fecha, sin TM y **sin foto**; no volver a buscarla ni a preguntar, va solo la que cargue Felipe. **Juan Andrés Rodríguez** es de la sub-16 (Torque; en Dropbox figura como «Juan Rodríguez»). Nunca cruzarles fecha, TM ni foto. Antes de cargar una foto por fecha, mirar que la fecha sea de la generación de la lista. En el código: `_JUV_HOMONIMOS`, `_JUV_FOTO_AJENA` y el chequeo de `scripts/chequeo-push.py` (un tmId en dos nombres frena el push).
- Periodistas con nombre y apellido (Rodrigo Vázquez), nunca apodos.
- No cambiar puestos de jugadores salvo pedido.
- Nombre en placas y textos al diseñador (Felipe, 11/12/2026): si a un juvenil lo conocen por el segundo nombre, va en `JUV_NOMBRE_PLACA` (ej. Juan Ignacio Varo → «I. Varo»); la ficha no cambia. Los dos González de la sub-16 van con doble apellido: 7.N. González Souza y 11.N. González Chagas.
- Doble nacionalidad: bandera chica y tenue al lado del nombre, solo para quien **nació** en otro país (no por pasaporte de ascendencia). Base única `window.JUV_PAIS_SEC` + `paisSec` de `JUGADORES`; helper `_paisSecDe`.

## Formatos generales de la web
- Hora con la h pegada y, si es en punto, sin «:00» (Felipe, 14/12/2026): 10h, 18h, 9:30h, nunca 10:00h. En el código, toda hora que se muestra pasa por `_hFmt` (una hora suelta) o `_hTxt` (texto con horas adentro); nunca `hora+'h'` a mano.
- Asterisco de aclaración pegado al texto.
- Colores de resultados: ganado verde, empatado amarillo, perdido rojo, **en toda la app** (todo resumen «xG xE xP», tarjetas de torneos incluidas: verde `#4ADE80`, amarillo `#FCD34D`, rojo `#F87171`; Felipe, 11/12/2026); goles a favor verde, en contra rojo. Con definición por penales, el color es el de la tanda. Los goles de la tanda (FIFA Period 11) **no** son goles del partido; la tanda va como informe aparte (`penTakers`, `penTakersRival`, `penPrimero`).
- Paleta de categorías única (`CAT_PAL`, la del Google Calendar). Evitar el violeta. El celeste es de Uruguay.
- **Sin emojis en la app** (Felipe, 21/12/2026: «no quiero emojis de whatsapp en la app, íconos útiles sí»; reemplaza la regla vieja de no borrar más emojis): donde un ícono ayuda a ubicarse va uno de Tabler (`<i class="ti ti-…">`, medallas y tarjetas incluidas); en textos planos (avisos, `<option>`, `textContent`) no va nada. Siguen las banderas de países y los signos de texto ✓ ✕ ✗ ★ ✎. No aplica a textos citados (posteos reales) ni a los mensajes que la app arma para copiar a WhatsApp. Lo controla `scripts/chequeo-push.py`.

## Reglas por tema (leer ANTES de tocar ese tema)
Están fuera de este archivo para no cargarlas en cada sesión. Si la tarea toca uno de estos temas, leé el archivo completo antes de hacer o decir nada:
- `docs/reglas/juveniles.md`: convocatoria semanal juvenil, marcas de estado (ALTA, BAJA, A PRUEBA…), lista para el diseñador, Pizarra juvenil, figuritas, alineación por TV, cobertura y goles juveniles.
- `docs/reglas/recordatorios.md`: cualquier recordatorio o tarea de la app (chip, horarios, día de Complejo, cobertura fotográfica, pedidos por chat).
- `docs/reglas/fichas-cumpleanos.md`: fichas (completa, títulos, familia, cuerpo técnico), cumpleaños y fallecidos.
- `docs/reglas/partidos.md`: fixture de torneos y amistosos, Selección Local, «Hoy/Mañana en Selección».
- `docs/reglas/calendar.md`: cualquier evento del Google Calendar «Selección | Planificación».
- `docs/reglas/servidor-automatico.md`: alertas en vivo, «Partidos de hoy», pestaña Noticias, control de estadísticas (auf-stats).
Regla nueva de uno de esos temas → va en su archivo, no acá.

## Fuentes
- **La app primero** (Felipe, 15/12/2026): para redactar o chequear algo (notas para auf.org.uy, placas, textos), los datos de jugadores salen de la app (fichas, convocatorias, Pizarra, partidos); auf.org.uy solo si la app no lo tiene. La app existe para tener todo nosotros. Si falta algo (ej. las listas de reserva históricas de la Mayor), se anota como hueco de la app.
- FIFA API (Mundiales juveniles): `api.fifa.com/api/v3/calendar/matches`, `live/football/{comp}/{season}/{stage}/{match}`, `timelines/...`.
- Transfermarkt: club actual, fechas, lugar de nacimiento (leer «Lugar de nacimiento», no «Nacionalidad»). Bloquea ráfagas: de a uno con pausa.
- Archivo Celeste (archivoceleste.com, Felipe 08/12/2026): segunda fuente para PJ y goles de la Mayor (y juveniles). Antes de llevarle algo al historiador de AUF, cruzarlo con Archivo Celeste; **En la app va lo que marca AUF** (Felipe, 08/12/2026): si la ficha de auf.org.uy tiene el dato, se carga ese aunque otra fuente diga distinto, y no se pregunta. Al historiador solo va lo que AUF no tiene o lo que está roto en la web; antes de preguntar, probar variantes del slug (con apellido materno, ej. jose-nasazzi-yarza). **Nunca mencionar Archivo Celeste** en lo que se le manda al historiador ni a nadie de AUF (es como su competencia): solo se usa para validar números (Felipe, 08/12/2026). Se lee desde el Chrome (buscador de /jugadores/general; la API pide token).
- Estadísticas de carrera: se corroboran con auf.org.uy ~48h después; si Felipe confirma un dato de la Pizarra, gana la Pizarra.

## Lo que NO se puede hacer desde la nube
La app Recordatorios de la Mac, el Chrome de Felipe con sus sesiones (X, Transfermarkt, FotMob), las tareas programadas locales y los archivos de Dropbox viven en su Mac: esas tareas se hacen en una sesión local.

## Agregados de Felipe
- Context7 (Felipe, 10/12/2026): `.mcp.json` del repo trae el MCP de Context7 (documentación actualizada de librerías y APIs, sin clave). Antes de tocar código que use una API externa (Supabase, Google Calendar, Express, FIFA) consultar Context7 en vez de confiar en la memoria. Desde la nube no anda (red bloqueada): se usa en sesiones locales.
- Tono: español rioplatense, corto y directo.
- Nunca decir «la nueva piel» para camisetas o indumentaria.
- Precisión total al vincular escudos con clubes.
- Cada regla nueva que se fije con Felipe se agrega también a este CLAUDE.md o, si es de un tema de `docs/reglas/`, a ese archivo.
- Navegador (corregido 02/12/2026): identificar el Chrome siempre por id, nunca por nombre («Browser N» cambia). Base Celeste con sesión de dueño = 8394ad6f (usarlo sin preguntar). Redes de la Selección (X @Uruguay, TikTok, Instagram, Meta Business Suite, YouTube, planilla de métricas) = b4149c14, perfil «Trabajo». Al terminar, cerrar todas las pestañas que abrió Claude, nunca las de Felipe.
- Datos de AUF: verificarlos siempre en auf.org.uy (o buscando en Google «<jugador> AUF») sin pedírselos a Felipe (01/12/2026).
- Estética Base Celeste en todo entregable (Felipe, 15/12/2026): widgets de iPhone, PDFs, páginas e infografías para Felipe salen por defecto con el look de la app (fondo navy `#0F1D2E`, tarjetas `#152539`, celeste `--cel2` `#00B4ED`, etiquetas en mayúscula con punto, color de categoría de `CAT_PAL` como barra o borde). Nada de estéticas genéricas: «¿para qué lo voy a querer con otra estética?».
- PDF e informes (Felipe, 08/12/2026): **estética siempre la de la app** (fondo navy, tarjetas redondeadas con borde del color de categoría `CAT_PAL`, celeste `--cel`, Inter/Space Grotesk, colores de resultados de la app). **Saltos de página ordenados:** ningún título ni sección queda partido entre hojas; cada bloque arranca en hoja nueva o con su título pegado a la tabla, filas sin cortar, y se mira cada página renderizada antes de entregar.
- Notas para auf.org.uy (Felipe, 22/12/2026: «meteme siempre título, bajada y texto»): siempre con los rótulos *título*, *bajada* y *texto*, cada uno en su renglón y con el contenido debajo. Vale también para lo que se pega en el chat o se pasa de un hilo a otro: nunca sacar los rótulos.
- Correos de Felipe a su jefe o a otras áreas (Felipe, 17/12/2026): antes de entregarlos, cruzar cada persona y su rol con lo que Felipe dijo. Al destinatario se lo nombra con su rol explícito («Marcos viaja como referente de la delegación»), nunca escondido en un «vos» dentro de una lista. Si una persona clave queda borrosa, el correo deja a Felipe mal parado.
- Resumen de partidos por año: en cada partido va el DT de ese partido (no el de la categoría), verificado; sin fuente queda marcado (Felipe, 08/12/2026).
