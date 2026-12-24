---
name: verify
description: Probar Base Celeste abriéndola de verdad en compu y celu. Usar después de cualquier cambio en public/index.html, antes de decir que está listo.
---
# Probar Base Celeste

1. `node scripts/verify.js --contra origin/main` (~1 minuto). Abre la app con los datos reales, recorre todas las pestañas en compu y celu, y frena por errores de JavaScript, pestañas vacías, botones que no hacen nada, «undefined» a la vista, contenido cortado, fotos que faltan o estilos sin cargar. Nunca escribe datos.
2. **Mirar las capturas** de lo que se tocó (la carpeta sale al final), en compu y en celu. La prueba ve lo roto, no lo feo ni un dato equivocado.
3. Si el cambio abre algo que la prueba no recorre (una ventana, un filtro, otra ficha), probarlo aparte y, si vale para siempre, sumarle un `paso(...)` a `scripts/verify.js`.

Qué hacer con el resultado:
- **FALLA**: corregir y volver a correr. Con `--solo <pestaña>` repite solo esa.
- **Ya estaba así antes**: no es del cambio. Avisarle a Felipe, no arreglarlo de paso.
- **No se repitió**: mirar la captura antes de seguir.
- **No se pudo hacer** (la Mac no tiene Node): mirar la app a mano en el navegador y decirle a Felipe que no se probó con esto.

Corre sola en cada push a `main` que toca la app (`.githooks/pre-push`). Un error que se escapó se convierte en un control nuevo acá o en `scripts/chequeo-push.py`.
