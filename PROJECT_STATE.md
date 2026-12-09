# PROJECT_STATE — Proyecto Vampire

- **Stack**: Vite 6.2.0 + TypeScript 5.7.2 + Phaser 3.90.0 (sin físicas de Phaser; matemática vectorial propia y colisión por distancia²)
- **Estado**: juego completo jugable (menú → 3 eras → jefes → game over) con legibilidad reforzada, 6 armas + 3 fusiones anacrónicas, animación procedural, récords persistentes, música procedural y despliegue en GitHub Pages.

## Árbol de archivos (`src/`)
```text
src/
├── main.ts
├── vite-env.d.ts
├── config/        (enemies, eras, fusions, game, index, metaUpgrades, pickups, upgrades, weapons).json/.ts
├── core/          GameState, ObjectPool, SpatialGrid, constants, math, obstacles, records, types
├── entities/      BreakableProp, Chest, Coin, Enemy, FloatingDamageText, Player, Projectile, WorldPickup, XPGem
├── scenes/        BootScene, GameOverScene, GameScene, MenuScene, UIScene
├── systems/       AudioSystem, CombatSystem, EraSystem, FloatingTextSystem, FxSystem, InfiniteGridSystem,
│                  InputSystem, ObstacleSystem, PickupSystem, SaveSystem, WaveSystem
└── ui/            DebugPanel, LegendaryCardAura, SettingsModal, UpgradeIcons, theme
```
Raíz: `AGENTS.md`, `CHANGELOG.md`, `PROJECT_STATE.md`, `index.html`, `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `tests/core.test.ts`, `scripts/build-sprites.mjs`, `.agents/rules/{project-state,git-push}.md`, `.github/workflows/deploy.yml`.

## Claves de configuración relevantes
- **`game.json`**: `camera.{designWidth:1120, designHeight:630, minViewportScale:1.0, maxViewportScale:2.2, normal/event/bossZoom, zoomLerp, levelZoomStart:1, levelZoomEnd:0.82, levelZoomStartLevel:1, levelZoomEndLevel:20, minCombinedZoom:0.75}` → 1.71× en 1920×1080; `player.size:38`; `pools` (enemigos 500, proyectiles 300, FX no usa pool de config); `balance`, `waves`, `xpGems`, `coins`, `chest`, `joystick`, `ui`.
- **`weapons.json`** (`Record<weaponId, WeaponConfig>`): `kind` (`projectile|orbit|aura|chain`), `damage`, `cooldownMs`, `range`, `pierce`, y opcionales `orbitRadius/orbitCount/orbitSpeed/orbitHitCooldownMs`, `auraRadius/auraTickMs`, `chainCount/chainRange`.
  - Proyectil: `stone`, `crossbow`, `laser`, `obsidian_rail`, `plague_reaper`.
  - Orbital: `orbit_stone`. Aura: `aura_medieval`. Cadena: `chain_future`, `chrono_storm`.
- **`fusions.json`** (`FusionConfig[]`): `id`, `name`, `description`, `requires:[a,b]`, `weaponId`. Pares: `stone+laser→obsidian_rail`, `crossbow+aura_medieval→plague_reaper`, `orbit_stone+chain_future→chrono_storm`.
- **`upgrades.json`**: pesos de rareza reales (`72/22/6` al subir, `10/55/35` en cofres), colores, cartas de estadística y `unlockWeapon` por era (`orbit_stone` primitiva; `crossbow` y `aura_medieval` medieval; `laser` y `chain_future` futuro); repetibles por rareza. Sin reparto forzado de una carta por rareza.
- **`enemies.json`**: arquetipos y stats; el tamaño visual se multiplica por `ENEMY_VISUAL_SCALE = 1.18` en `Enemy` (el radio de colisión no cambia). Los 3 jefes declaran `bossAbilities` (`seismic_slam`/`magma_rain`, `spore_nova`/`cursed_pools`, `laser_sweep`/`missile_barrage`) y `bossAbilityIntervalMs` (2400–2600 ms).
- **`pickups.json` / `eras.json` / `metaUpgrades.json`**: sin cambios de esquema; escenografía por era en `era.obstacles`.

## Sistemas implementados
- **Core**: `ObjectPool` O(1), `SpatialGrid` distancia², `GameState` (XP `7/7..70/escalado`, multiplicadores con topes, frenesí, `rollUpgradeChoices` ponderado por `rarityWeights`/`chestRarityWeights`, sin ids ni efectos repetidos (`stat` + `weaponId`), y últi Cataclismo 0–100 cargada por kills/gemas con `consumeUltimate`), `records` (`computeRunScore = segundos + kills*3 + nivel*25 + era*120`, ×2.2 al ganar).
- **Entidades**: `Player` (sprite por era, `computeWalkPose`/`computeIdlePose`, lean ±0.075 rad, squash al recibir daño y pulso al disparar, contorno oscuro + borde cian + sombra, aura ígnea pulsante y barra dorada de frenesí bajo la vida); `Enemy` (`syncSprite` con caminar/idle/hit squash/pop de aparición, `flipX`, sin giro hacia el jugador, contorno + borde claro + sombra, telegráfico, escalado de evento y `bossAttackIndex` que alterna los patrones de jefe); `Projectile` (rotación por dirección de vuelo), `XPGem`, `Coin`, `Chest`, `BreakableProp`, `WorldPickup`, `FloatingDamageText`.
- **`CombatSystem`**: proyectiles en abanico, orbitales con daño por contacto y cooldown por enemigo **y por rompible** (rompen tinajas/barriles/cápsulas con número, chispa y sonido), aura de área por tick, cadena que salta entre enemigos con relámpago quebrado aditivo (halo de color + núcleo blanco) y destello por salto; daño centralizado en `applyEnemyDamage` (número, chispa, knockback, sonido, explosión y `playKill`). `triggerUltimate` consume el medidor y barre a todos los enemigos de la vista (620 × daño; jefes limitados al 22% de su vida máxima con empuje reducido a 420 y limpieza de todos los proyectiles enemigos en pantalla); `repelEnemiesAround` sirve a la onda de evolución. IA de jefe: alterna patrones con aviso en suelo de 850 ms — Golpe Sísmico (anillo 230 px), Lluvia de Magma (3 zonas), Nova de Esporas (12 proyectiles lentos con 2 huecos), Charcos Malditos (2 charcos de 5,2 s + 3 diablillos), Barrido Láser (120° en 1,4 s) y Descarga de Misiles (4 puntos en cruz); el jefe queda plantado mientras telegrafía.
- **`FxSystem`**: pool fijo de 200 sprites aditivos + anillos, rayos y 8 pilares de energía; partículas manuales, estelas, fogonazo, chispas, muertes, anillos de aura/fusión, `ultimateShockwave` (3 anillos, 6 rayos, 64 chispas), `evolutionCharge` (chispas ascendentes, anillo, pilar y arco opcional), `eventPortal` (runa expansiva + pilar + ascuas), `frenzySpark`, `frenzyBurst`, `bossZone` (marcador de suelo rojo/naranja o charco tóxico), `bossBeam` (haz aditivo del barrido láser) y `bossImpact` (anillo + escombros); 16 anillos, 8 pilares, 10 zonas y 4 haces reutilizables.
- **`ObstacleSystem`**: chunks deterministas de 512 px; rocas como formaciones de polígonos irregulares con facetas, grietas y guijarros; ruinas de ladrillo con borde roto; barreras con esquinas y núcleo; esfera segura de 210 px y dibujo solo de chunks visibles.
- **`PickupSystem`**: props, cofres, pickups, gemas y monedas; `isSpawnBlocked` empuja cualquier rompible fuera de rocas/muros (inicial, periódico y debug).
- **`WaveSystem`**: spawns fuera de cámara con margen `1/zoom`, pesos por arquetipo, reciclaje por distancia², eventos 35–45 s con callback `onEventSpawn` para pintar el portal de cada enemigo, jefes; sin spawns dentro de la escenografía y como máximo un jefe vivo (`spawnBoss` rechaza duplicados). Con jefe activo el tope de enemigos normales baja al 25% (`core/waveScaling`) y el intervalo de spawn se multiplica por 1,5 para despejar la arena.
- **`EraSystem`**: reloj de 3 eras, paletas con crossfade, jefes por era y final, escalado de dificultad; al agotarse el reloj aparece el jefe y el avance queda sellado (`bossGateActive`) hasta derrotarlo, con el tiempo de espera contado para la puntuación; emite `ERA_CHANGED` (música y fusiones reaccionan).
- **`AudioSystem`**: Web Audio sin archivos; buses independientes `musicGain` y `sfxGain` bajo `masterGain`, escalados por `musicVolume` (nivel 0,75 de headroom) y `sfxVolume` con `setVolumes`; música procedural por era (`startMusic/setMusicEra/stopMusic`, arpegio+bajo+pad, scheduler con lookahead que se reanuda en el primer gesto) y SFX de disparo, impacto, kill, moneda, gema en racha, cofre, legendaria, `playEventAlert` cinematográfico (sub-bass + cuerno metálico filtrado), jefe, muerte, fusión, récord, `playUltimate` (sub drop + estruendo metálico + acorde), `playUltiReady` (arpegio cristalino de cuatro notas al llenar el medallón), `playEvolutionCharge`/`playEvolutionClimax` y `playBossDefeat` (fanfarria de metales + timbal con la música atenuada al 30% durante 1,2 s). Silencio único (`setMuted`/`toggleMute`) sobre ambos buses y omisión de notas mientras está silenciado.
- **`SaveSystem`**: `localStorage` v2 con monedas, niveles de forja, `record` (`score/kills/level/survivedMs/eraIndex/victory/runs/victories`) y `settings` (`musicVolume`/`sfxVolume` 0,8; `showDamageNumbers`/`screenShake`/`showFps` a `true`; `devToolsEnabled` a `false`), `submitRun`, `updateSettings` con saneado y pasos de 10%, `hasSeenUltiTutorial`/`markUltiTutorialSeen` para el tutorial único de la Ulti, `resetProgress` (conserva ajustes), migración desde saves v1; `addCoins` agrupa el volcado cada `1500 ms` y `flush()` fuerza escritura inmediata (pausa, tienda, fin de partida).
- **`FloatingTextSystem`**: pool acotado de 40 textos con reciclaje del más antiguo; `setDamageNumbersVisible(false)` silencia solo los números de daño, manteniendo avisos de curación/eventos.
- **UI/escenas**: `main.ts` HiDPI (`dpr ≤ 2`), `theme.ts`, `SettingsModal` reutilizable (volúmenes −/+ al 10% con prueba de SFX, interruptores ON/OFF, reset de progreso en dos pasos y toggle de pestaña DEV), `MenuScene` (Jugar + Ajustes en la misma fila, forja + insignia de récord + mute + música ambiental), `UIScene` (HUD con barra de jefe y aviso `DERROTA AL JEFE`, medallón de últi de 74 px clicable/táctil con icono de relámpago, porcentaje, tecla `[E]`, anillo de carga, destello continuo dorado/cian y aviso flotante de primer uso, pausa, 3 cartas con medallón — sprite de arma o icono vectorial de `UpgradeIcons` —, cofres, estandarte táctico de oleada con subtítulo, línea dorada/carmesí y salida a 1,8 s, pulso dorado de bordes al recoger Frenesí, menú de pausa con Ajustes, joystick); `GameScene` añade el Cataclismo con micro-slowmo de 150 ms, el alejamiento progresivo de cámara por nivel (1,0× → 0,82×, suelo 0,75× con zoom de jefe) y la cinemática de evolución de era (1,3 s: zoom ×1,45 progresivo, vibración, pilares/rayos ADD, destello, sprite nuevo, onda de repulsión e invulnerabilidad de 1,6 s), `GameOverScene` (resumen, puntuación, mejor marca y aviso de récord), `DebugPanel` con pestaña lateral `[DEV]` plegable (Estado con Cargar Ulti 100%, Progresión e Invocaciones) visible con `import.meta.env.DEV` o `settings.devToolsEnabled`.

## Assets (`public/assets/`, 38 PNG, `953 KB`)
- Suelos 128×128 tileables (`stone`, `medieval`, `future`), 35 entidades/props/armas con alfa real, pipeline `scripts/build-sprites.mjs` (`sharp`). Respaldo geométrico sin 404.

## Verificación
- `npm run typecheck` OK · `npm test` **38/38** (`tests/core.test.ts`, `vitest.config.ts` limita a `tests/`) · `npm run build` OK.
- Deploy automático a GitHub Pages en cada push a `main`.

## Pendientes
- [ ] Prueba visual/interactiva en navegador: modal de Ajustes en menú y pausa, buses de audio, pestaña DEV en build de producción, medallón de Ulti de 74 px con tutorial y zoom progresivo por nivel.
- [ ] Balance de armas nuevas y fusiones (orbitales/cadena pueden dominar el late game).
- [ ] Atlas de frames para jugador y jefes (hoy animación procedural).
- [ ] Mecánicas de `APUNTES.txt`: escuadrón evolutivo y núcleo civilizatorio en `(0, 0)`.
