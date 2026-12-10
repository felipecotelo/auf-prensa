# AUF Prensa — instrucciones para Claude

App de trabajo de Felipe (prensa de la Selección Uruguaya, AUF). Producción: https://baseceleste.up.railway.app (deploy automático con cada push a `main`). Español rioplatense, respuestas cortas, sin volcar salidas largas.

## Cómo trabajar en el repo
- Siempre `git pull` antes de editar (puede haber cambios de otras sesiones).
- **Cómo se publica (regla única para todas las sesiones, locales o del proyecto, 01/12/2026):** lo que Felipe pide se hace de punta a punta y **directo a `main`, sin PR y sin pedirle que apruebe nada**: probar en local (renderizado), pushear, verificar en producción y, si falla, revertir. No juntar cambios ni posponer. Solo preguntar si hay riesgo real de perder datos o ambigüedad de diseño. Avisar al terminar, corto. Commits con la línea final `Co-Authored-By:` del modelo que corresponda.
- **Nunca `git add -A`** ni `git add public`: un add masivo borró 321 fotos y escudos de producción. Agregar archivos concretos (`git add public/index.html`) y mirar `--stat` antes de pushear.
- **Hooks (10/12/2026):** `.claude/settings.json` frena solo `git add -A`/`.`/`public`, `git commit -a`, `git push --force`, commits o pushes que borren archivos de `public/` y `{{` en `public/index.html`. Si un borrado en `public/` es a propósito y Felipe lo pidió, se repite el comando con `AUF_OK_BORRAR=1`. Nunca desactivar los hooks para pasar.
- Código: casi todo en `public/index.html` (JS/CSS/datos en un solo archivo), más `server.js` y `fifa-sync.js`.
- Al insertar CSS con scripts Python, ojo con las llaves dobles `{{ }}` en strings que no son f-string: rompieron toda la hoja de estilos una vez. Revisar CSS además de JS.
- Probar en local antes de pushear: `python3 -m http.server 3012 --directory public` y abrir `localhost:3012/index.html`. Todo cambio visual se mira renderizado (captura), no alcanza con «se ve bien por el código».

## Datos (Supabase `sync_data`)
- La app sincroniza claves `auf4_*` en Supabase (`sync_data`, `key`/`value` como string JSON).
- Escritura: mientras la protección de escritura no esté activa (sin `OWNER_KEY` en Railway), se puede escribir con la clave pública de `server.js` (`SB_ANON_KEY`). **Cuando esté activa, la clave pública ya no escribe:** todo pasa por el servidor (`/api/sb/sync` con la sesión del dueño). Ver `docs/seguridad-escritura.md`. Las claves secretas (`SUPABASE_SERVICE_KEY`, `AUTH_SECRET`, `OWNER_KEY`) viven solo en Railway: nunca en el repo ni en el chat.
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
- Periodistas con nombre y apellido (Rodrigo Vázquez), nunca apodos.
- No cambiar puestos de jugadores salvo pedido.
- Doble nacionalidad: bandera chica y tenue al lado del nombre, solo para quien **nació** en otro país (no por pasaporte de ascendencia). Base única `window.JUV_PAIS_SEC` + `paisSec` de `JUGADORES`; helper `_paisSecDe`.

## Formatos de la web
- Hora con la h pegada: 12h, 18:00h, 26h.
- Asterisco de aclaración pegado al texto.
- Colores de resultados: ganado verde, empatado amarillo, perdido rojo; goles a favor verde, en contra rojo. Con definición por penales, el color es el de la tanda. Los goles de la tanda (FIFA Period 11) **no** son goles del partido; la tanda va como informe aparte (`penTakers`, `penTakersRival`, `penPrimero`).
- Paleta de categorías única (`CAT_PAL`, la del Google Calendar). Evitar el violeta. El celeste es de Uruguay. No borrar más emojis de los que ya hay.
- Fixture de torneos: encabezado por etapa (Fase de grupos · Grupo X / cruces / final), partidos ordenados por fecha, tarjeta `jm-card`. Amistosos: encabezado por ventana («Viaje a X · mes año» / «Amistosos en Uruguay · mes año»). Doble amistoso = dos partidos, nunca «ida y vuelta». Torneos amistosos dentro de «Amistosos prep.» (Felipe, 07/12/2026): la tarjeta del torneo (`tm-card`, con «Ver el torneo») queda como encabezado y abajo van listados todos sus partidos.
- Marcas de estado en la convocatoria semanal juvenil: pestaña de color pegada arriba de la ficha (`fx-llam`). Existentes: TRABAJARÁN CON LA SUB-17, INVITADO A ENTRENAR, FUERA DE LA LISTA, NO LO CEDE SU CLUB (`noCedido`, naranja), SE SUMÓ MÁS TARDE (`sumoTarde`; con `sumaDesde:'AAAA-MM-DD'` futuro dice «SE SUMA EL MIÉRCOLES» hasta ese día, 07/12/2026), SE LESIONÓ (`seLesiono`, solo puntual). Un lesionado común lleva solo el borde rojo. Varias pestañas a la vez van en fila (`fx-llam-row`), centradas sobre el borde, sin pisarse; ALTA y BAJA también son pestañas `fx-llam`. ALTA POR LESIÓN (07/12/2026): `alta:true` + `altaPor:'<a quién sustituye>'` → borde verde, pestaña «ALTA POR LESIÓN» y tooltip «Sustituye a X»; la baja se lista sola en el aviso de cambios.
- Convocatoria a un torneo (07/12/2026): `convocadosFecha:'Convocatoria <torneo> · fechas'` (ej. «Convocatoria Copa UC»); en ese bloque no van los partidos (están en el torneo), solo los jugadores con dorsal.
- Figuritas juveniles (Felipe, 10/12/2026): figurita = foto individual de ficha del jugador (Dropbox, ej. sub-20: «4. Sub-20/2026-2027/3. Sudamericano/1. Figuritas», origen «X. Juegos ODESUR/1. reservados»). Cada vez que se carga o cambia una convocatoria juvenil (altas incluidas), cruzar los convocados con la carpeta de figuritas de esa categoría (conector de Dropbox, sin importar tildes ni segundo nombre) y avisarle a Felipe quién no tiene para crearla (Gemini, su prompt fijo); las que existen en el origen se copian, nunca se pisan. La app no ve Dropbox: dentro de la app el aviso es el de siempre (`_recFotosJuvDerivados`, «sacar fotos individuales a…», y el cartel «Sin foto en la última convocatoria»), que mira la foto de la ficha.
- Juveniles que suben de una categoría menor (Felipe, 07/12/2026): base única `window.JUV_SUBE_DE` (nombre → categoría de origen). En las fichas de otra categoría llevan siempre el borde del color de origen (`_catCol`); la semana del alta, además, la pestaña «SUBE DE LA SUB-17».
- Convocatoria semanal juvenil = cadena de los jueves (Felipe, 03/12/2026): 1) consultar la actividad de la semana que viene, 2) marcar qué categorías entrenan (las no marcadas no aparecen más), 3) pedir la convocatoria, 4) publicarla. Usa el contexto: categorías en torneo (`REC_SIN_CONV_TORNEO`) no se ofrecen; si la vigente sigue entrenando después del jueves, el paso 3 sale el último día de entrenamiento, a la hora en que termina ese entrenamiento en el Calendar, con la acotación «sale con suerte ese día; si no, el <día siguiente>» (Felipe, 09/12/2026).
- Recordatorios «día de Complejo» (`diaComplejo:true`, 03/12/2026): aparecen recién el primer día, desde hoy, con una ida marcada en el Calendar personal (eventos «Complejo AM/PM», `complejoDias` de `/api/mis-idas`); sin ida marcada no se muestran.
- Duración y reingresos (04/12/2026): en la Pizarra juvenil, «Tiempos» (`m.dur`, sin cargar = 90) y reingresos (entrada extra en `subs` con `re:true`, botón ↻ en la ficha del que salió). Los minutos se calculan por tramos con `_amistMinutos`. Un reingreso no suma otro PJ.
- Categorías en negrita automática (04/12/2026): en Tareas y en el detalle de recordatorios, «sub-XX» se muestra en negrita al renderizar (`_catBold`, solo visual, no se guarda).
- «Conseguir la alineación» en torneos con partidos seguidos (Felipe, 09/12/2026): si la categoría juega el día del aviso, no sale en pleno partido sino un rato después de que termina (inicio + 2:30h, `alVencer`); si ese partido termina después de las 19h, pasa a las 10h del día del partido.
- «Publicar de entrenamiento» (Felipe, 09/12/2026): sale 1 h después de que termina el entrenamiento cubierto, según el Calendar «Selección | Planificación» (`entrenos` de `/api/mis-idas`); si ese día hay dos, toma el último. Nunca a hora fija.
- Torneos amistosos con `soloInforme:true` (Copa UC, Felipe 09/12/2026): de sus partidos solo se publica el informe post-partido; no salen los recordatorios de clips de goles. Después del partido sale «Mandar a hacer informe» con botón de copiar (`_recInformeDisTxt`, texto armado con los datos cargados). Data para el diseñador, por WhatsApp: «*resultado*» 1-2 (gol de Nombre Apellido) · «*titulares*» `dorsal.Inicial. Apellido` por líneas de atrás hacia adelante y de derecha a izquierda, el 9 último · «*ingresaron*» mismo formato.
- Partidos juveniles por TV (Felipe, 10/12/2026): se comunica la alineación. Marca `m.porTV` o `tvFechas` del torneo → recordatorio «Publicar alineación de …» el día del partido, 1:30h antes (`alipub|`).
- Selección Local (Felipe, 10/12/2026): partidos del más viejo al más nuevo con encabezado por ventana, próximos al final (`SELECCION_LOCAL.proximos`, no suman en Jugados) y cada partido con la Pizarra común (`LOCAL_PIZARRA` → `auf4_amist_juv_local_ciclo`, motor `_buildJuvAmistosos('local','ciclo')`). Fuente: histórico AUF `/historico-partidos/24/`.
- Chip de recordatorios (Felipe, 10/12/2026): hora con h («hoy 19:00h») y, si se pasó con «mañana»/«+1 día», «· postergado» (`r.postergado`). Cobertura: «Publicar las fotos del entrenamiento sub-XX». Chip, etiqueta #Cat, círculos, «mañana» y «no aplica» siempre en una sola fila, la etiqueta en esa fila y no en el título (Felipe, 10/12/2026). Si no entra, el chip se corta con «…» (primero lo de después del «·», después la hora); nunca baja un botón. Panel derecho de 360px. Un aviso por día de cobertura: no se unifican.
- Vínculos familiares (Felipe, 10/12/2026): base única `FAMILIA_PARES` (cada par una vez, con `relA`/`relB`). En las tres fichas va **un solo círculo de familia** (`ti-users-group`) montado sobre el borde derecho, a media altura (`_famRail` → `_famBtn`; en la hoja de celu de la Mayor, arriba a la derecha). Al pasar el mouse (o tocar en celu) aparece un cartel con todos los vínculos, uno por línea («Padre de X y Z», «Abuelo de Y»), cada nombre con link a su ficha. Nada de píldoras. Los íconos de la fila de arriba (C, estrella, «pasó por más de una categoría») son círculos iguales con glifos del mismo tamaño, nunca emojis.
- Panel Recordatorios de Inicio: queda blanco. Recordatorios con titular de una línea y acotación mínima; el día del partido en el título solo si el aviso llega con más de 1 día de anticipación.

## Calendar «Selección | Planificación»
- Id `s6dj1nnp4cmf9k2l5c9d2i6tv8@group.calendar.google.com`. Solo la app AUF escribe ahí. Siempre `notificationLevel NONE` (nunca avisar a invitados). Descripciones cortas.
- Partido con hora confirmada: evento con hora (sin la hora en el título); sin hora: día completo.
- **Finales = «doble evento»** (Felipe, 02/12/2026): toda final va dos veces el mismo día, una barra de día completo con el título de la final y, apenas hay hora, además el evento con hora (con rival y estadio). Ejemplo correcto: sáb 5/12, Copa AUF y Segunda AUF. Contrastar horarios con más de una fuente (365scores suele fallar).
- De los cronogramas juveniles se toman solo los horarios de entrenamiento (y los viajes, de día completo). Las concentraciones van como «Sub-XX | Concentración», de día completo, con una descripción mínima («Concentran de miércoles a jueves»), sin horarios internos (Felipe, 07/12/2026). Durante un viaje no se cargan entrenamientos: solo la salida y la vuelta (Felipe, 07/12/2026). Si los horarios cambian según el día, la `fecha` de la convocatoria va sin hora para que la app no pise los eventos.
- Toda semifinal/final del fútbol uruguayo y todo torneo oficial que nos toque va al Calendar apenas se sabe.
- Calendar de Google y calendario de la app son cosas distintas: no mezclar.

## Cumpleaños y fechas históricas
- La app avisa de todo cumpleaños con fecha cargada. Se saluda en redes solo a Leyendas o a quien estuvo convocado en una de las 2 últimas listas de la Mayor (`_saludoAplica`); los ex DT se ven pero no se saludan.
- Todo reservado de la Mayor necesita ficha, fecha confirmada y cumpleaños en el Calendar (lo controla una tarea local diaria).
- **Todas las Leyendas tienen que estar en el Calendar** (Felipe, 03/12/2026), igual que los convocados de las 2 últimas listas y los reservados: «Cumpleaños Nombre», día completo, cada año, color 1, libre, aviso 15h antes. Quien se suma como Leyenda (`LEGENDS_BASE` o `auf4_legends`) lleva su evento en el mismo momento. Control automático en la app (`_cumpleCalControl`, cada vez que lee el Calendar): crea solo lo que falta y, si no puede, deja un recordatorio. Ex DT: aparte, no entran en el control.

## Fuentes
- FIFA API (Mundiales juveniles): `api.fifa.com/api/v3/calendar/matches`, `live/football/{comp}/{season}/{stage}/{match}`, `timelines/...`.
- Transfermarkt: club actual, fechas, lugar de nacimiento (leer «Lugar de nacimiento», no «Nacionalidad»). Bloquea ráfagas: de a uno con pausa.
- Archivo Celeste (archivoceleste.com, Felipe 08/12/2026): segunda fuente para PJ y goles de la Mayor (y juveniles). Antes de llevarle algo al historiador de AUF, cruzarlo con Archivo Celeste; **En la app va lo que marca AUF** (Felipe, 08/12/2026): si la ficha de auf.org.uy tiene el dato, se carga ese aunque otra fuente diga distinto, y no se pregunta. Al historiador solo va lo que AUF no tiene o lo que está roto en la web; antes de preguntar, probar variantes del slug (con apellido materno, ej. jose-nasazzi-yarza). **Nunca mencionar Archivo Celeste** en lo que se le manda al historiador ni a nadie de AUF (es como su competencia): solo se usa para validar números (Felipe, 08/12/2026). Se lee desde el Chrome (buscador de /jugadores/general; la API pide token).
- Estadísticas de carrera: se corroboran con auf.org.uy ~48h después; si Felipe confirma un dato de la Pizarra, gana la Pizarra.
- Avisos en vivo de los convocados (`alertas-convocados.js`, Felipe 10/12/2026): cada 90 s el servidor mira en 365scores los partidos de los clubes de la última lista de la Mayor y manda al celular de Felipe (app ntfy, tema derivado de `AUTH_SECRET` u `NTFY_TOPIC`; link en `/api/alertas/suscribir`, solo dueño) goles, asistencias, expulsiones y salidas por lesión. Clubes que 365scores nombra distinto van en `_RES_CLUB_ALIAS` de `server.js` (ej. Al-Diriyah FC = Diriyah, RC Deportivo A Coruña = RC Deportivo): si falta uno, no aparece en «Partidos de hoy» ni sale «Enviar noticia del gol de X».
- Control automático (`auf-stats.js`, 01/12/2026): el servidor lee PJ y goles de la Mayor en auf.org.uy 48h después de cada partido de las Fechas FIFA y cada 30 días (`auf4_auf_stats`); la app avisa en Recordatorios si una ficha no coincide. Se corrige la ficha (total de `JUGADORES`) o, si la app tiene razón, se anota en `_STATS_AUF_OK`. Compara jugadores con partidos desde 1950 (antes, auf.org.uy viene incompleto). Retirados verificados contra auf.org.uy llevan `fijo:true` en `JUGADORES`: cifra oficial, ningún proceso la recalcula (Felipe, 08/12/2026: PJ y goles salen de AUF; si AUF no tiene el dato, se le avisa a Felipe para que lo suba el historiador).

## Lo que NO se puede hacer desde la nube
La app Recordatorios de la Mac, el Chrome de Felipe con sus sesiones (X, Transfermarkt, FotMob), las tareas programadas locales y los archivos de Dropbox viven en su Mac: esas tareas se hacen en una sesión local.

## Agregados de Felipe
- Context7 (Felipe, 10/12/2026): `.mcp.json` del repo trae el MCP de Context7 (documentación actualizada de librerías y APIs, sin clave). Antes de tocar código que use una API externa (Supabase, Google Calendar, Express, FIFA) consultar Context7 en vez de confiar en la memoria. Desde la nube no anda (red bloqueada): se usa en sesiones locales.
- Tono: español rioplatense, corto y directo.
- Nunca decir «la nueva piel» para camisetas o indumentaria.
- Precisión total al vincular escudos con clubes.
- Cada regla nueva que se fije con Felipe se agrega también a este CLAUDE.md.
- Navegador (corregido 02/12/2026): identificar el Chrome siempre por id, nunca por nombre («Browser N» cambia). Base Celeste con sesión de dueño = 8394ad6f (usarlo sin preguntar). Redes de la Selección (X @Uruguay, TikTok, Instagram, Meta Business Suite, YouTube, planilla de métricas) = b4149c14, perfil «Trabajo». Al terminar, cerrar todas las pestañas que abrió Claude, nunca las de Felipe.
- Datos de AUF: verificarlos siempre en auf.org.uy (o buscando en Google «<jugador> AUF») sin pedírselos a Felipe (01/12/2026).
- PDF e informes (Felipe, 08/12/2026): **estética siempre la de la app** (fondo navy, tarjetas redondeadas con borde del color de categoría `CAT_PAL`, celeste `--cel`, Inter/Space Grotesk, colores de resultados de la app). **Saltos de página ordenados:** ningún título ni sección queda partido entre hojas; cada bloque arranca en hoja nueva o con su título pegado a la tabla, filas sin cortar, y se mira cada página renderizada antes de entregar.
- Resumen de partidos por año: en cada partido va el DT de ese partido (no el de la categoría), verificado; sin fuente queda marcado (Felipe, 08/12/2026).
