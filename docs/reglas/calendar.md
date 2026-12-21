# Calendar «Selección | Planificación»

Reglas de Felipe, movidas tal cual desde CLAUDE.md (21/12/2026). Cada regla nueva de este tema va acá.

- Id `s6dj1nnp4cmf9k2l5c9d2i6tv8@group.calendar.google.com`. Solo la app AUF escribe ahí. Siempre `notificationLevel NONE` (nunca avisar a invitados). Descripciones cortas.
- Partido con hora confirmada: evento con hora (sin la hora en el título); sin hora: día completo.
- **Finales = «doble evento»** (Felipe, 02/12/2026): toda final va dos veces el mismo día, una barra de día completo con el título de la final y, apenas hay hora, además el evento con hora (con rival y estadio). Ejemplo correcto: sáb 5/12, Copa AUF y Segunda AUF. Contrastar horarios con más de una fuente (365scores suele fallar).
- De los cronogramas juveniles se toman solo los horarios de entrenamiento (y los viajes, de día completo). Las concentraciones van como «Sub-XX | Concentración», de día completo, con una descripción mínima («Concentran de miércoles a jueves»), sin horarios internos (Felipe, 07/12/2026). Durante un viaje no se cargan entrenamientos: solo la salida y la vuelta (Felipe, 07/12/2026). Si los horarios cambian según el día, la `fecha` de la convocatoria va sin hora para que la app no pise los eventos.
- **App y Calendar juntos** (Felipe, 12/12/2026): cada partido que se carga o cambia en la app (rival, hora, fase) se actualiza en el mismo momento en el Calendar «Selección | Planificación». Nunca uno solo.
- Toda semifinal/final del fútbol uruguayo y todo torneo oficial que nos toque va al Calendar apenas se sabe.
- Calendar de Google y calendario de la app son cosas distintas: no mezclar.
- Partidos en boceto (17/12/2026, sub-20 enero 2027): en el Calendar de día completo «Sub-20 | vs. a definir (a confirmar)», descripción «Boceto, a confirmar…», sin «Juega la XX». En la app no van a la Pizarra hasta confirmarse: solo recordatorios en cadena (pedir datos a gerencia → cargarlos).
- «Juega la XX» (Felipe, 11/12/2026): cada día que una categoría juega, además del partido va un evento de día completo «Juega la 20» (la 16, la 15…) en el color de la categoría (sub-20 = 6, sub-16 = 3, sub-15 = 9), libre y sin descripción.
- Selección Local = marrón chocolate (Felipe, 12/12/2026): todo evento «Local | …» va en «Marrón chocolate» (#795548), color nuevo de la paleta de la web de Google Calendar. La API solo acepta `colorId` 1–11 (rechaza el 12), así que no se puede poner por API: se cambia a mano en la web (clic derecho → Marrón chocolate). Hoy la app no crea eventos de la Local. No usar flamingo (Suárez) ni arándano/uva (sub-15/sub-16).
- Torneos en el Calendar (Felipe, 11/12/2026): van los partidos, como siempre (con hora, rival y estadio). Nada de info de reglamento (cupos, repechajes, formatos) ni plazos administrativos: eso va en Info general del torneo y en Recordatorios de la app.
