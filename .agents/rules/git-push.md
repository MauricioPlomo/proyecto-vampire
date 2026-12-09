---
trigger: always_on
---

# Regla Permanente: Subir cada cambio a GitHub

Después de **cualquier** modificación de código, configuración o documentación del proyecto, debes publicarla en GitHub antes de dar la tarea por terminada. No esperes a que el usuario lo pida.

## Flujo obligatorio

1. **Verificar** lo tocado: `npm run typecheck` y `npm test`; añade `npm run build` si el cambio afecta al bundle o a los assets.
2. **Documentar** según `.agents/rules/project-state.md`: actualizar `PROJECT_STATE.md` y `CHANGELOG.md` en el mismo commit.
3. **Commit** con mensaje en español, breve y concreto (una o dos frases sobre el porqué), añadiendo solo los archivos de la tarea.
4. **Push** a `main` en `MauricioPlomo/proyecto-vampire` (`git push origin main`).
5. **Confirmar** que el workflow `Deploy to GitHub Pages` termina en verde y reportar el hash del commit.

## Límites

- Un cambio = al menos un commit y un push; nunca dejes trabajo local sin subir al acabar.
- Si el push o el workflow fallan, investiga y corrige antes de responder; si es imposible (credenciales, red), dilo explícitamente en la respuesta.
- No hagas `force push`, no reescribas historia ya publicada y no subas secretos, `node_modules/`, `dist/` ni `tmp-art/`.
