# PROJECT_STATE — Proyecto Vampire

- **Stack**: Vite 6.2.0 + TypeScript 5.7.2 + Phaser 3.90.0 (sin físicas de Phaser; matemática vectorial propia y colisión por distancia²)
- **Estado**: Fase 4 + UI `unslop` (HiDPI `dpr ≤ 2`, cámara con escala por viewport × zoom táctico) + suelos `128×128` Fase 5 activos (`stone`, `medieval`, `future`) + arte completo (35 sprites con alfa real) + escenarios con colisión + caminar procedural (`bob`, `squash`, `flipX`) + `DebugPanel` (DEV)

## Árbol de archivos (`src/`)
```text
src/
├── main.ts
├── vite-env.d.ts
├── config/
│   ├── enemies.json
│   ├── eras.json
│   ├── game.json
│   ├── index.ts
│   ├── metaUpgrades.json
│   ├── pickups.json
│   ├── upgrades.json
│   └── weapons.json
├── core/
│   ├── GameState.ts
│   ├── ObjectPool.ts
│   ├── SpatialGrid.ts
│   ├── constants.ts
│   ├── math.ts
│   ├── obstacles.ts
│   └── types.ts
├── entities/
│   ├── BreakableProp.ts
│   ├── Chest.ts
│   ├── Coin.ts
│   ├── Enemy.ts
│   ├── FloatingDamageText.ts
│   ├── Player.ts
│   ├── Projectile.ts
│   ├── WorldPickup.ts
│   └── XPGem.ts
├── scenes/
│   ├── BootScene.ts
│   ├── GameOverScene.ts
│   ├── GameScene.ts
│   ├── MenuScene.ts
│   └── UIScene.ts
├── systems/
│   ├── AudioSystem.ts
│   ├── CombatSystem.ts
│   ├── EraSystem.ts
│   ├── FloatingTextSystem.ts
│   ├── InfiniteGridSystem.ts
│   ├── InputSystem.ts
│   ├── ObstacleSystem.ts
│   ├── PickupSystem.ts
│   ├── SaveSystem.ts
│   └── WaveSystem.ts
└── ui/
    ├── DebugPanel.ts
    ├── LegendaryCardAura.ts
    ├── UpgradeIcons.ts
    └── theme.ts
```

## Esquema de claves `.json`
- **`src/config/game.json`**:
  - `display`: `width`, `height`, `backgroundColor`
  - `textures`: `size`, `squareKey`, `circleKey`, `triangleKey`, `diamondKey`, `hexagonKey`, `boltKey`, `chestKey`, `coinKey`
  - `world`: `gridCellSize`, `majorGridEvery`, `gridColor`, `majorGridColor`, `axisColor`, `gridLineAlpha`, `majorGridLineAlpha`
  - `camera`: `followLerp`, `roundPixels`, `normalZoom`, `eventZoom`, `bossZoom`, `zoomLerp`, `designWidth`, `designHeight`, `minViewportScale`, `maxViewportScale`
  - `player`: `spawnX`, `spawnY`, `speed`, `size`, `maxHp`, `invulnerabilityMs`, `color`, `hitFlashColor`, `hitFlashDurationMs`, `textureKey`, `spritePath?`, `hpBar.{width,height,offsetY,bgColor,borderColor,highColor,midColor,lowColor}`
  - `pools`: `enemies`, `projectiles`, `enemyProjectiles`, `xpGems`, `coins`, `chests`, `floatingTexts`, `breakableProps`, `worldPickups`
  - `balance`: `maxMagnetMultiplier`, `maxHpCap`, `maxMoveSpeedMultiplier`, `enemyHpScalingPerMinute`, `enemySpeedScalingPerMinute`, `eraHpStepBonus`, `eraSpeedStepBonus`, `lateGameStartMinute`, `lateGameHpScalingPerMinute`, `maxEnemySpeedScale`, `bossHpScalingPerMinute`
  - `spatialGrid`: `cellSize`
  - `waves`: `spawnIntervalMs`, `enemiesPerSpawn`, `spawnMarginPx`, `maxAutoEnemies`, `debugBurstCount`, `despawnDistanceMultiplier`, `directionalSpawnBias`
  - `eras`: `debugFastEras`
  - `xpGems`: `textureKey`, `spritePath?`, `size`, `radius`, `color`, `mergedColor`, `mergeThreshold`, `baseMagnetRadius`, `magnetSpeed`
  - `coins`: `textureKey`, `spritePath?`, `size`, `radius`, `color`, `mergedColor`, `mergeThreshold`, `magnetSpeed`, `defaultDropChance`, `defaultValue`
  - `chest`: `textureKey`, `spritePath?`, `size`, `radius`, `color`
  - `joystick`: `baseRadius`, `knobRadius`, `maxDistance`, `deadZone`, `baseColor`, `baseAlpha`, `strokeColor`, `strokeAlpha`, `knobColor`, `knobAlpha`
  - `ui`: `hudMargin`, `xpBarHeight`, `fpsUpdateIntervalMs`
- **`src/config/enemies.json`** (`Record<enemyId, EnemyConfig>`):
  - Base: `id`, `name`, `archetype` (`chaser|shooter|charger|boss`), `isBoss?`, `maxConcurrent?`, `textureKey`, `spritePath?`, `size`, `radius`, `color`, `hitFlashColor`, `hitFlashDurationMs`, `speed`, `maxHp`, `contactDamage`, `xpValue`, `coinDropChance?`, `coinValue?`, `coinDropCount?`, `knockbackResistance?`
  - Shooter: `preferredRange`, `telegraphMs`, `fireCooldownMs`, `projectileSpeed`, `projectileDamage`, `projectileColor`, `projectileRadius`, `projectileSize`
  - Charger: `triggerRange`, `telegraphMs`, `dashDurationMs`, `dashSpeedMultiplier`, `dashCooldownMs`
- **`src/config/weapons.json`** (`Record<weaponId, WeaponConfig>` — `stone`, `crossbow`, `laser`): `id`, `name`, `textureKey`, `spritePath?`, `size`, `radius`, `color`, `damage`, `cooldownMs`, `projectileSpeed`, `range`, `lifetimeMs`, `pierce`
- **`src/config/upgrades.json`**: `rarityWeights`, `chestRarityWeights` (`common|rare|legendary`), `rarityColors.{common,rare,legendary}.{label,borderColor,badgeColor}`, `upgrades[]` (`id`, `title`, `description`, `rarity`, `stat` [`damage|fireRate|maxHp|moveSpeed|magnetRadius|unlockWeapon|heal|coins`], `value`, `repeatable?`, `weaponId?`, `eraId?`)
- **`src/config/pickups.json`**: `enemyDropChance` (`0.015`), `pickupSettings.{size,radius,magnetSpeed,despawnDistanceMultiplier}`, `propsSettings.{spawnIntervalMs,maxActive,initialCount,spawnMarginPx,dropChance,minorMinCount,minorMaxCount,minorGemValue,minorCoinValue,minorCoinChance}`, `pickups.<id>.{id,name,effect,value,overflowXp?,durationMs?,color,textureKey,spritePath?,weight}`, `propsByEra.<eraId>[].{id,name,textureKey,spritePath?,size,radius,maxHp,color,hitFlashColor}`
- **`src/config/eras.json`**: `debugFastEras`, `transitionDurationMs`, `eras[]` (`id`, `name`, `durationSeconds`, `fastDurationSeconds`, `backgroundColor`, `gridColor`, `majorGridColor`, `axisColor`, `accentColor`, `floorSpritePath?`, `playerSpritePath?`, `enemyIds[]`, `bossId`, `unlockWeaponIds[]`, `spawnIntervalMs`, `enemiesPerSpawn`), `randomEvents.{minIntervalMs,maxIntervalMs,firstEventMinMs,firstEventMaxMs,events.<swarm|elite_squad|firing_line|golden_horde>}`
- **`src/config/metaUpgrades.json`**: `upgrades[]` (`id`, `title`, `description`, `stat` [`maxHp|damage|moveSpeed|magnetRadius|coinGain`], `valuePerLevel`, `maxLevel`, `baseCost`, `costMultiplier`, `formatSuffix?`, `formatAsPercent?`, `accentColor`)
- **Raíz**: `CHANGELOG.md`, `index.html`, `package.json` (`test` → `vitest run`), `tsconfig.json` (`include: ["src"]`), `vite.config.ts` (plugin `public-assets-manifest` / `virtual:public-assets`, `base: './'`, `server.allowedHosts: true`), `tests/core.test.ts` (14 tests), `scripts/build-sprites.mjs` (pipeline de sprites con `sharp`), `.agents/rules/project-state.md`, `.agents/rules/git-push.md`, `.gitignore`, `.github/workflows/deploy.yml` (build + GitHub Pages)

## Sistemas implementados
- **Core & Config**: `ObjectPool` (`releaseAt` O(1)), `SpatialGrid` (distancia²), `GameState` (curva XP `7/7..70/escalado`, `heal`, `coins`, `frenzy`, relleno `repeatable`, `maxHpCap: 240`, bonos meta), `config/index.ts`, `constants` (`DEBUG_*`), `math`, `types`.
- **Entidades**: todas soportan `resolveSpriteVisual`: `Player` (`applyEraSprite`, `grantInvulnerability`, `godMode`, caminar procedural), `Enemy` (`applyEventModifiers`, `isEventEnemy`, `syncSprite(dtMs)` con `flipX`/bob y sin rotación), `Projectile`, `XPGem`, `Coin`, `Chest` (`ADD`), `BreakableProp` (pool 40), `WorldPickup` (`pickupId/effect/value`, `size: 34`, anillo `ADD`), `FloatingDamageText`.
- **Caminar procedural**: `computeWalkPose` (fase por distancia, `bobY` hasta `-6 %` del tamaño, `scaleX -3.5 %` / `scaleY +5 %`); los teleport de jefe se descartan comparando el paso con `4× speed` para no disparar la zancada.
- **Sistemas**: `InputSystem`, `InfiniteGridSystem` (suelo `TileSprite` + transición, cobertura expandida por `1/camera.zoom`), `ObstacleSystem` (escenarios deterministas por chunk de 512 px, forma y paleta por era, esfera segura de 210 px en el origen, dibujo solo de chunks visibles), `EraSystem` (evolución de sprite del jugador y transición por era), `WaveSystem` (`getTacticalCombatState`, márgenes/despawn ajustados a `1/camera.zoom`, `setAutoSpawnEnabled`, reciclaje distancia², pesos de spawn por arquetipo, spawns fuera de muros, eventos 35–45 s), `CombatSystem`, `PickupSystem` (rompibles 1/14/7s, drop 75% menor / 25% perk, `spawnBreakablePropNearPlayer`, collect previo a `releaseAt`, imán 2,5×, merge ≤140 px), `FloatingTextSystem`, `AudioSystem`, `SaveSystem` (`resetShopUpgrades`).
- **Escenas y UI (`unslop` + `theme.ts`)**: `main.ts` (`Scale.NONE` + `zoom: 1/dpr` con `dpr = min(devicePixelRatio, 2)` y `antialiasGL`), `theme.ts` (`getRenderDpr`, `getLogicalViewport`, `syncUiCameraForDpr`, `resolution: dpr` en textos), `BootScene` (precarga `player_<era>.png` si existe en `public/assets/`), `MenuScene` (`dividerY` explícito sin solapes, hasta `1232 px`, medallones `UpgradeIcons.ts`), `GameScene` (`computeViewportZoom` = `resolveViewportZoomScale(w/dpr, h/dpr)` congelado en `player.isDying`, multiplicado por `resolveTacticalZoomMultiplier`), `UIScene` (HUD/modales/joystick escalados en lógico CSS y `resolution: dpr`), `GameOverScene`, `DebugPanel` (2 columnas aislado en DEV).

## Assets (`public/assets/`, límite total < 8 MB; peso actual `953 KB` en 38 PNG)
- **`floors/` (`128x128` px PNG `RGB`, tileables)**: `stone.png`, `medieval.png`, `future.png` (`99 511 B`).
- **`entities/` (35 PNG con canal alfa real)**: `player.png` + `player_<era>.png` (3), `boss_<era>.png` (3) y los 12 enemigos de era, a 192–224 px de origen y escalados en juego a `32`/`64` px.
- **`props/`**: `xp_gem`, `coin`, `chest`, `gold_chest`, `heal_food`, `total_magnet`, `frenzy_boost` y los 6 rompibles por era (`stone_urn`, `stone_totem`, `medieval_barrel`, `medieval_crate`, `future_capsule`, `future_beacon`).
- **`weapons/`**: `stone`, `crossbow` y `laser`, dibujados en horizontal mirando a la derecha (el sprite rota con la dirección de vuelo).
- **Pipeline**: `scripts/build-sprites.mjs` (dev-dependency `sharp`) muestrea el fondo plano, aplica una rampa de alfa por distancia de color, sangra el color interior hacia el borde para evitar halos rosas, recorta y escala a lienzo cuadrado. Fuentes en `tmp-art/` (ignorado por git); verificado `keyed=0` en los 34 sprites procesados.
- **Respaldo sin 404**: `BootScene`/`resolveSpriteVisual` siguen generando texturas geométricas tintadas si falta cualquier sprite, y `InfiniteGridSystem` mantiene la cuadrícula procedural.

## Pendientes
- [ ] Revisar en partida la nueva escala de cámara (`1.5×` en `1920×1080`) y la animación de caminar; ajustar amplitudes si el bob resulta mareante.
- [ ] Animación por frames (atlas) para jugador y jefes: hoy el caminar es procedural, sin arte nuevo.
- [ ] Bug conocido: `SaveSystem.addCoins()` serializa `localStorage` en cada moneda recogida (posible micro-tirón en móvil).
- [ ] Bug conocido: `EraSystem` avanza de era al agotar el reloj aunque el jefe siga vivo, por lo que pueden coexistir varios jefes en pantalla.
- [ ] Prueba visual e interactiva en navegador del flujo completo (`MenuScene` → `GameScene` → `GameOverScene`).
- [ ] Evaluar mecánicas de `APUNTES.txt`: escuadrón evolutivo, fusión anacrónica de armas y núcleo civilizatorio en `(0, 0)`.
