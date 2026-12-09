# AGENTS.md — Reglas del repositorio

Resumen operativo de las reglas permanentes en `.agents/rules/`. Leerlas completas antes de tocar código.

## Antes de editar
- Leer `PROJECT_STATE.md` y `.agents/rules/{project-state,git-push}.md`.
- Revisar `CHANGELOG.md` para conocer el último estado publicado.

## Verificación obligatoria
Antes de dar una tarea por terminada:

```bash
npm run typecheck   # opcional pero recomendado si se tocó TypeScript
npm test            # obligatorio
npm run build       # obligatorio si cambia el bundle o los assets
```

No se acepta una tarea con tests o build en rojo. Un fallo se corrige en el código, nunca saltando tests ni relajando aserciones.

## Documentación obligatoria (mismo commit)
- **`PROJECT_STATE.md`**: foto técnica actual, máximo **150 líneas**, sin historial. Debe reflejar árbol de archivos, claves de JSON, sistemas implementados y pendientes reales.
- **`CHANGELOG.md`**: registro humano en español, **orden cronológico inverso** (lo más reciente arriba). Cada bloque lleva encabezado `YYYY-MM-DD HH:MM` + título corto y, solo si aplica, las listas `Añadido`, `Modificado` y `Corregido`.

## Publicación obligatoria
Después de cualquier cambio de código, configuración o documentación:

1. Commit en español, breve y concreto, añadiendo solo los archivos de la tarea.
2. `git push origin main` al repo `MauricioPlomo/proyecto-vampire`.
3. Verificar que el workflow **Deploy to GitHub Pages** termina en verde y reportar el hash del commit.

```bash
git push origin main
export PATH="$PATH:/c/Program Files/GitHub CLI"
gh run list --workflow "Deploy to GitHub Pages" --limit 1
gh run watch <run-id> --exit-status --interval 10
```

## Límites
- Nunca `force push`, reescribir historia publicada ni subir secretos.
- No commitear `node_modules/`, `dist/`, `tmp-art/` ni las carpetas sin trackear de `.agents/skills/`.
- Si el push o el deploy fallan por credenciales o red, decirlo explícitamente en la respuesta final.
