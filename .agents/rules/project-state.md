---
trigger: always_on
---

# Regla Permanente: Actualización de `PROJECT_STATE.md` y `CHANGELOG.md`

Después de **cualquier** modificación, adición o eliminación de código (`.ts`, `.html`, `.css`) o archivos `.json`, debes actualizar obligatoriamente **dos archivos** en la raíz del proyecto **antes** de dar por terminada la tarea, manteniendo una separación estricta entre ambos:

## 1. `PROJECT_STATE.md` (foto actual y técnica)
- **Solo estado vigente**: Mantener únicamente la fotografía técnica actual del proyecto, **sin historial antiguo ni registro de cambios pasados**.
- **Máximo 150 líneas**: Mantener el documento por debajo de 150 líneas en todo momento; compactar entradas si crece.
- **Puramente técnico y conciso**: Sin párrafos narrativos ni explicaciones largas; solo listas técnicas, árboles y esquemas clave.
- **Contenido siempre al día**:
  1. **Árbol de archivos en `src/`** (añadir, renombrar o quitar rutas modificadas).
  2. **Esquema de claves de cada `.json`** (`src/config/*.json` y JSON raíz si cambian).
  3. **Sistemas implementados** (módulos en `core/`, `entities/`, `systems/`, `scenes/`, `ui/`).
  4. **Lista de pendientes** (bugs abiertos, verificaciones faltantes y próximos hitos).
- **Exactitud estricta**: Incluir únicamente rutas, símbolos y estados verificados en el repositorio.

## 2. `CHANGELOG.md` (registro cronológico para lectura humana)
- **Idioma y orden**: Redactado en español claro y ordenado cronológicamente **de más reciente a más antiguo**.
- **Formato obligatorio por bloque**: Cada entrada debe incluir:
  - Encabezado con **fecha y hora (`YYYY-MM-DD HH:MM`)** y un **título corto** del bloque.
  - Hasta tres listas concisas en este orden: **`Añadido`**, **`Modificado`** y **`Corregido`**, **omitiendo por completo cualquier lista que esté vacía**.
- **Sin relleno**: Puntos breves, comprensibles y estrictamente fieles a los cambios reales realizados.
