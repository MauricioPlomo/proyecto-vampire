# Origen del arte

Todo el arte de `entities/`, `props/` y `weapons/` se generó con un modelo de imagen por IA
(herramienta `generate_image`) el 2026-12-09 y se procesó en el propio repositorio con
`scripts/build-sprites.mjs`.

- **Sin licencias de terceros**: no se usó ningún pack o recurso externo.
- **Alfa real**: cada sprite se generó sobre un fondo magenta plano y se recortó a canal alfa
  (verificado `keyed=0` en los 34 sprites procesados). No hay falsos fondos ni damero horneado.
- **Suelos**: `floors/stone.png`, `floors/medieval.png` y `floors/future.png` son anteriores a
  esta tanda de arte.
- **Reproducible**: las fuentes originales viven en `tmp-art/` (ignorado por git);
  `node scripts/build-sprites.mjs` reconstruye los PNG finales desde ellas.
- **Declaración**: si el juego llega a una tienda (por ejemplo Steam), hay que declarar contenido
  pregenerado con IA en su formulario de contenido.
