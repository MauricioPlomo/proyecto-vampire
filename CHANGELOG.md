# CHANGELOG — Proyecto Vampire

Registro cronológico de cambios del proyecto (ordenado de más reciente a más antiguo).

## 2026-12-10 20:17 — Bestiario de piedra con sprites reales y caminar animado
### Añadido
- `scripts/process-stone-rework.mjs`: pipeline `sharp` que hace flood-fill del fondo magenta desde los bordes con tolerancia para JPEG, descarta el magenta encerrado (interior del lazo de la honda), aplica despill y alfa suave en el contorno, conserva únicamente el componente conectado mayor, recorta márgenes y exporta celdas de 64×64 y 96×96.
- Sprites nuevos: `stone_crawler.png` (dientes de sable), `stone_ram.png` (jabalí salvaje), `stone_slinger.png` (cazador tribal), `stone_brute.png` (oso cavernario), `boss_stone.png` de 96×96 (mamut primordial), `player_stone.png`/`player.png` y la hoja `player_stone_walk.png` de 128×64 con los dos frames del cavernícola normalizados a la misma altura, eje X central y línea de pies.
- Animación `player_stone_walk` (2 frames, 7,5 FPS, bucle) registrada en `BootScene` y reproducida por `Player` al moverse en la Era de Piedra; al detenerse vuelve al frame 0 y el contorno y el borde copian el frame activo.
- `raw_sprites/` (JPG originales y respaldos `*_antiguo.png`) queda fuera de `public/` y añadido a `.gitignore`, así que no se empaqueta ni se publica.

### Modificado
- `enemies.json`: nombres visibles de la Era de Piedra alineados con los sprites — Dientes de Sable, Jabalí Salvaje, Cazador Tribal, Oso Cavernario y Mamut Primordial como jefe — sin tocar IDs internos, estadísticas ni balanceo.
- `Player.applyEraSprite`: la Era de Piedra usa la hoja de caminar como cuerpo (frame 0 en reposo) si está precargada; Medieval y Futura conservan sus PNG estáticos.

## 2026-12-10 18:41 — Héroe sin hombreras procedurales
### Modificado
- `Player`: se eliminan `drawPauldrons`, el `Graphics` de hombreras con su seguimiento por frame y el campo `classAccent`, de modo que el héroe se ve limpio en las tres eras (incluida la Era de Piedra) y solo conserva el arma inicial en la mano.
- `characters.json` no cambia: `classEmblem` y `tintColor` siguen alimentando el emblema del menú y el borde del héroe.

## 2026-12-10 18:35 — Audio potente, guías de fusión, Ulti eléctrica y móvil sin solapes
### Añadido
- `AudioSystem`: `masterGain` sube de 0,24 a **0,72** y la cadena pasa por un `DynamicsCompressorNode` (`threshold -8`, `knee 12`, `ratio 4`) antes de `ctx.destination`, para que música y efectos suenen altos sin recortar en altavoces de móvil.
- Guía de evolución en las cartas de Subida de Nivel y Cofre: icono de la pareja y `Combina con: <arma>` si falta el ingrediente, o `¡FUSIÓN LISTA! → <arma evolucionada>` en dorado/cian cuando ya se posee. En cartas compactas la pista va en la fila inferior y en las minúsculas se integra en la descripción.
- Receta compacta `+ pareja → fusión` junto a cada arma base del Arsenal de la pausa, en verde si la fusión está lista y en gris si falta la pareja.
- Rayos cian aditivos alrededor del medallón del Cataclismo mientras la Ulti está lista: arcos quebrados sobre el borde, descargas radiales y halo azul pulsante, redibujados a ~14 Hz (sin coste por frame).
- `playUltiReady` suma un barrido eléctrico ascendente antes del arpegio cristalino y se limita a un disparo cada 0,6 s.
- Test de layout del menú: el título siempre queda bajo la fila de monedas/silencio y las tarjetas nunca invaden el carril de `Héroe: ...`.

### Modificado
- `Player`: el sprite conserva sus colores naturales; el color del arquetipo solo tiñe el borde y las hombreras (el cuerpo ya no lleva `setTint`).
- Panel de pausa en móvil: crece a 560 px de alto, la fila de Pacto se apila (nombre en su propia línea) y los valores usan el ancho que deja la etiqueta, así un nombre largo nunca se solapa.
- En bloques de media pantalla se reduce la tipografía y se ocultan los iconos de fila cuando no caben; el Arsenal reserva altura para una segunda línea de receta.

### Corregido
- Medido con Playwright a 412×915, 320×568 y 1280×800: título contra ficha de monedas, tarjetas de héroe contra `Héroe: ...`, etiqueta y nombre del Pacto, y todos los textos de cartas y pausa quedan sin intersecciones (15 comprobaciones por viewport, cero errores de página).

## 2026-12-10 12:10 — Telemetría de partida en la pestaña DEV
### Añadido
- Bloque `TELEMETRÍA` en `DebugPanel` (solo DEV): tiempo de partida hasta los niveles 5, 10 y 15 (`m:ss` o `—` si no se alcanzó) y monedas ganadas con el reloj actual de la expedición.
- `GameState.levelTimestampsMs`: `consumeLevelUp` anota el `elapsedTimeMs` de cada nivel; se reinicia con la partida. Sin cambios de balance.
- Test del registro de tiempos y de su reinicio: `npm test` pasa a **80/80**.

## 2026-12-10 12:00 — Smoke test reutilizable
### Añadido
- `scripts/smoke.mjs`: arranca la página, espera a `window.game`, comprueba WebGL, menú activo, Cinzel 700 y Plus Jakarta Sans 700 cargados, inicia una expedición, cierra el Pacto, abre la subida de nivel y verifica arma inicial a nivel 1, cero errores de página y capturas en `tmp-art/` (`--dpr`, `--width`, `--height`, `--channel`, `--out`). Sale con código 1 si algo falla.
- Instalación documentada en la cabecera del script (`npm i --no-save playwright`), sin tocar `package.json`.

## 2026-12-10 11:50 — El destierro de un nivel de arma ya no bloquea el arma
### Corregido
- `isUpgradeEligible` solo ofrecía `current + 1` y `banishUpgrade` retiraba esa carta para el resto de la partida: desterrar el nivel N de un arma la dejaba clavada en N-1 para siempre y, como las fusiones exigen nivel 5, también mataba esa fusión sin avisar.
- Nuevo `getNextWeaponLevelTarget(weaponId)`: se ofrece el siguiente tramo **no desterrado**. El arma sigue llegando a nivel 5 con los tramos que queden (el jugador pierde el bonus del tramo desterrado, que es el coste real del destierro) y con los 3 destierros de la Forja el nivel 5 siempre sigue siendo alcanzable.
- Dos tests de regresión: destierro del nivel 2 y subida hasta 5 con fusión desbloqueada, y destierro de los niveles 2, 3 y 4 con el 5 aún elegible. `npm test` pasa a **79/79**.

## 2026-12-10 11:40 — Nitidez de texto medida y corregida
### Añadido
- `computeCanvasBuffer` en `ui/theme.ts`: el canvas se dimensiona con una caja CSS entera y un buffer de `round(css × dpr)`, y Phaser deriva el `zoom` de ambos, así que `getLogicalViewport` devuelve exactamente el ancho CSS. El override `?renderDpr=3` permite subir el tope de densidad por dispositivo.

### Modificado
- `index.html` y `BootScene` cargan Cinzel 700 y Plus Jakarta Sans 700: la UI pedía `fontStyle: '700'` en 11 estilos y el navegador los sintetizaba.
- `syncUiCameraForDpr` activa `camera.roundPixels`, así cada etiqueta de UI cae en un píxel de dispositivo entero aunque su posición lógica sea fraccionaria (centradas de ancho impar, `width / 2`).
- `FloatingDamageText`/`FloatingTextSystem` rasterizan los textos de mundo a la resolución del zoom real de cámara (`dpr × viewportZoom × tacticalZoom`, redondeado a 0,25 y con techo 3): a 1920×1080 pasan de `resolution: 1` a `1,75` con zoom `1,714`, en lugar de ampliarse desde el atlas de 15 px. Se recalcula solo cuando el zoom cambia más de 0,12.
- `refreshCardFocusVisuals` ya no escala la carta enfocada a 1,03: el foco se marca solo con el borde, sin remuestrear los glifos.
- Mínimo legible en 11 px: suben las etiquetas de 8,5–10 px del menú (arma inicial, resumen de stats, estado, subtítulo del CTA, aviso de la Forja, compra de héroe), del HUD (subtítulo de evento, barra de jefe, tecla `[E]`, aviso de Ulti, detalles de la pausa). En las tarjetas compactas de héroe el bloque de arma y stats se ancla de abajo arriba para que un resumen de dos líneas no choque con la fila de estado.

### Corregido
- Medido con Playwright a `deviceScaleFactor` 1, 1,25, 1,5, 2 y 3 (1280×800, 1093×769 y 412×915): el buffer y el tamaño CSS ya no se separan del dpr (antes la caja CSS quedaba en 1092,8 px para un layout de 1092,8). En pantallas 3× el canvas se sigue dibujando a 2 ppc: la captura del móvil 3× se veía blanda y sigue igual salvo que se use `?renderDpr=3`.

## 2026-12-10 13:00 — Perseguidores nuevos y tono de bajas en racha
### Añadido
- Dos variantes de perseguidor: `zigzag`, que serpentea lateralmente girando el vector de dirección con un seno lento, y `explorer`, que retrocede durante ~1 s y después embiste a 1,35× de velocidad, alternando 2,2 s de persecución y 1,4 s de retirada.
- `AudioSystem.playKill`: el tono asciende con las bajas encadenadas dentro de 0,85 s (hasta seis pasos, con techo de 720 Hz) y vuelve al tono base al dejar de matar.

### Modificado
- `rollChaseMode` reparte seis modos entre los chasers: 30 % directo, 16 % intercepto, 12 % + 12 % flanqueo, 16 % zigzag y 14 % explorador.
- El zigzag acumula fase y usa `approxOctagonalDistance`; el explorador solo alterna un temporizador. Sin asignaciones ni `Math.sqrt` en el bucle caliente y sin cambios de stats ni balance.

## 2026-12-10 12:10 — Recambio, salto y destierro con economía de Forja
### Añadido
- Tres contadores por partida en `GameState`: `rerollsRemaining`, `skipsRemaining` y `banishesRemaining`, más `banishedUpgradeIds` para retirar cartas del pool el resto de la expedición; todos se reinician con `reset()`.
- Tres mejoras permanentes en `metaUpgrades.json`: `meta_reroll` (90 × 1,9), `meta_skip` (110 × 2,0) y `meta_banish` (130 × 2,1), a 3 niveles. La Forja completa pasa de **1.824** a **4.156** monedas, para que las monedas sigan siendo un sumidero real.
- Fila de acciones en el modal de subida (escritorio y móvil): `Recambiar [R]`, `Saltar [X]` (concede 35 % de la XP del nivel) y `Desterrar [B]`, con contador, estado deshabilitado y atajos de teclado.
- Medallón vectorial de flechas encontradas para las tres mejoras de la Forja.
- Tests de recambio, salto con XP, destierro fuera de las tiradas, reinicio y conversión de niveles de Forja a contadores: `npm test` pasa a **77/77**.

### Corregido
- El cierre del modal tras elegir carta se extrae a `advanceLevelUpFlow`, compartido por carta, salto y destierro, para que los cofres y la XP sobrante sigan encadenando pasos correctamente.

## 2026-12-10 11:00 — Niveles por arma y fusiones con requisito
### Añadido
- Nivel propio por arma (1–5) en `GameState` (`weaponLevels`) con multiplicadores de daño y cadencia por arma: el nivel se resetea con la partida y cada arma desbloqueada entra a nivel 1.
- 48 cartas de nivel en `upgrades.json` (cuatro por cada una de las 12 armas, incluidas las fusiones): suben el arma al siguiente nivel y conceden un bonus propio distinto en cada tramo (+12% daño en Nv 2, +14% cadencia en Nv 3, +20% daño en Nv 4, +22% daño y +12% cadencia en Nv 5). Solo son elegibles con el arma equipada, en el nivel anterior y sin estar al máximo.
- Insignia de nivel en las cartas (`Rara · Nv 2`, `Legendaria · Nv 1` en desbloqueos) y nivel visible en el Arsenal de la pausa (`Nv 3`, `Fusión · Nv 2`).
- Tests de subida, tope, elegibilidad secuencial, condición de fusión, reinicio y presencia de las 48 cartas: `npm test` pasa a **72/72**.

### Modificado
- `CombatSystem` aplica el daño y la cadencia propios de cada arma al disparar, al aura, a la cadena y a las piedras orbitales, además de los multiplicadores globales.
- `checkWeaponFusions` exige ahora poseer ambas armas **y** al menos una de ellas a nivel máximo; poseerlas sin subirlas ya no desbloquea la fusión.

## 2026-12-10 10:10 — Cascada de texto en las cartas de Pacto
### Corregido
- `UIScene.addArcanaCard`: la etiqueta `PACTO MORADO`, el nombre y la descripción se colocan ahora en cascada según la altura real de cada texto, así un nombre de dos líneas ("Imán Gravitacional") ya no pisa la etiqueta ni empuja la descripción encima del título.
- En modo compacto el medallón, el nombre y la descripción se reducen y la descripción disminuye de tamaño (hasta 9 px) para reservar el espacio restante de la tarjeta; si aun así no cabe, se oculta en lugar de desbordar el marco.
- Revisados "Atraer gemas…" y "Curarse al 100%…": el corte era el solape de la descripción con el título, no un artefacto de resolución.

## 2026-12-10 02:50 — Cresta de Cataclismo y capas de botín
### Añadido
- Icono vectorial propio de Cataclismo en el botón de la Ulti: núcleo energético, 8 picos radiales y doble anillo de onda expansiva (dorado/cian al estar lista, apagado durante el enfriamiento), con el estado (`100%` o `24s`) y `[E]` centrados debajo.
- `WORLD_DEPTHS` en `core/constants` con el orden de capas del mundo y un test que fija que el botín quede sobre el suelo y siempre por debajo de enemigos y jugador.

### Modificado
- Botón circular de la Ulti sin el rótulo superior recortado ni el trazo horizontal: el icono se redibuja en cada cambio de estado (porcentaje, segundos o recuperación).
- Gemas, monedas, perks, cofres y rompibles bajan a profundidades 2,2–2,7, por debajo de la sombra enemiga (4) y del jugador (9+), en lugar de mezclarse con ellos.
- Halos de perks y cofres más pequeños y finos (trazo 1,3–1,5 px, menor alfa y pulso corto) para que muchos objetos en pantalla no saturen la arena.

## 2026-12-10 02:20 — Enfriamiento de la Ulti y menú cronológico animado
### Añadido
- Enfriamiento obligatorio de 25 s tras cada Cataclismo (`ultimateCooldownMs` en `game.json`): el medallón muestra los segundos restantes en tono apagado y la Ulti no se puede lanzar aunque el medidor esté al 100 %.
- Fondo vivo del menú: panorama con las tres bandas de suelo de era desplazándose en paralelo, fundidos suaves entre eras, velo oscuro con viñeta radial, grietas y portales cronológicos; si existe `public/assets/ui/menu_bg.png` se usa como base bajo el mismo velo.
- Partículas ambientales (brasas volcánicas, polvo dorado y chispas cian) que adoptan la paleta del arquetipo seleccionado en las tarjetas de héroe.
- Icono vectorial propio de Piedras Orbitales (rocas irregulares alrededor de un núcleo) en el Arsenal Equipado de la pausa y en las cartas de nivel.
- Tests del enfriamiento (bloqueo con medidor lleno, 18 s tras 7 s y desbloqueo a los 25 s) y de las bajas sin carga: `npm test` pasa a **66/66**.

### Modificado
- `CombatSystem` marca las bajas causadas directamente por `triggerUltimate` (`skipUltiCharge`) para que no recarguen el medidor de la siguiente.
- Botón circular de la Ulti rediseñado: sin el rótulo superior recortado, con icono, estado (`100%` o `18s`) y tecla `[E]` centrados y legibles.
- `GameState` expone `canCastUltimate` y `getUltimateCooldownSeconds`, y descuenta el enfriamiento en `updateBuffs`; `BootScene` genera la viñeta radial del menú y precarga el fondo opcional.

## 2026-12-10 01:40 — Tres armas espectáculo, una por era
### Añadido
- **Lanza de Sílex** (`flint_spear`, Era de Piedra): nova radial de 8 lanzas a 360° que sube a 10 y 12 con mejoras de proyectiles, 780 px/s, perforación 3, giro hacia su dirección de vuelo y estela de polvo. Es el arma inicial del Berserker Primitivo.
- **Lluvia de Flechas** (`arrow_rain`, Era Medieval): localiza el grupo de enemigos más denso, dibuja un aviso circular de 350 ms en el suelo y lanza 14 flechas ardientes en picado con chispas e impacto en área de 56 px.
- **Salva de Micro-Misiles** (`micro_missiles`, Era del Futuro): ráfaga escalonada de 6 misiles (70 ms entre lanzamientos) con giro teledirigido suave, estela alterna cian/magenta y explosión de 58 px al impactar.
- Texturas procedurales nítidas en `BootScene` para lanza, flecha ardiente y micro-misil, con `projectileAspect` para mantener su proporción alargada.
- SFX propios en `AudioSystem`: `playSpearNova`, `playArrowRain`, `playMissileVolley` y `playSpectacleImpact` (estallido compartido, limitado a 60 ms).
- Medallones vectoriales `createWeaponMedallion` para las tres armas, usados en sus cartas de desbloqueo.
- `core/weaponMath` con `computeNovaSpearCount` (8→12, tope) y `findDensestCluster` (objetivo de la lluvia), cubiertos junto a la configuración y el desbloqueo por era con 5 tests nuevos: `npm test` pasa a **64/64**.

### Modificado
- `weapons.json`: nuevos `kind` `nova`, `rain` y `missiles`, con parámetros de nova, lluvia y salva (`novaCount`, `rainArrows/rainTelegraphMs/rainRadius/rainSpread`, `missileCount/missileIntervalMs/homingTurnRate`) y `splashRadius`.
- `upgrades.json`: cartas de desbloqueo `unlock_flint_spear` (piedra, rara), `unlock_arrow_rain` (medieval, legendaria) y `unlock_micro_missiles` (futura, legendaria).
- `CombatSystem` gestiona el disparo radial, el aviso y la lluvia diferida, y la salva escalonada con teledirección y daño en área; los impactos comparten un presupuesto de FX (uno cada 45 ms) para no saturar el pool.
- `FxSystem` añade `explosion` (doble anillo + escombros) y `Projectile` admite `splashRadius`, `explodeOnExpire`, `homingTurnRate`, estela propia y reorientación.


## 2026-12-10 01:10 — Héroe limpio, tarjetas grandes, pausa ampliada y proyectiles por era
### Añadido
- Proyectiles enemigos por era: `stone_shard` (piedra dentada que gira sobre sí misma), `crossbow_bolt` (virote con punta de acero y plumas de bronce) y `plasma_dart` (dardo alargado con núcleo incandescente), con texturas generadas al arrancar, orientación por dirección y estela aditiva corta.
- `core/projectileStyles` con las recetas visuales compartidas por `BootScene` y `Projectile` (textura, largo/ancho y giro).
- Emblemas de clase `chrono` (reloj de arena), `berserker` (lanzas de sílex cruzadas) y `techno` (núcleo hexagonal con circuito) y emblemas vectoriales de Alcance y Carga de Ulti en `UpgradeIcons`.
- Identidad de clase en partida: hombreras vectoriales propias y arma inicial en la mano, con paleta y tinte del arquetipo.

### Modificado
- Tarjetas de héroe del menú: hasta 400 px de alto, retrato y emblema de clase centrados arriba sin pisar el texto, nombre a 22–24 px, descripción a 14–16 px, placa «ARMA INICIAL» destacada y estadísticas en líneas con icono; la rejilla centra las tarjetas en el espacio vertical libre.
- Armas iniciales diferenciadas: Viajero con Piedra Arrojadiza, Berserker con Lanza de Sílex (`flint_spear`) y Tecnomante con Pulso Láser.
- Ficha de Expedición: modal hasta 960×660, textos de Progreso/Atributos/Arsenal +30 %, emblemas junto a Daño, Cadencia, Velocidad, Imán y Pacto activo, sprites reales de las armas y acciones en rejilla 2×2 en móviles estrechos.

### Corregido
- Eliminado por completo el círculo/aro translúcido de color que envolvía al protagonista: el héroe se ve limpio sobre el suelo y solo Frenesí, escudos y cinemáticas dibujan efectos alrededor.


## 2026-12-10 00:36 — Menú con pestañas, Pactos con iconos y Ficha de Expedición
### Añadido
- `ui/menuLayout` con `computeMenuLayout`, `computeHeroGrid` y `computeForgeGrid`: cabecera, rail de pestañas, CTA y rejillas adaptativas sin dependencias de Phaser, cubiertas por 3 tests nuevos (`npm test` pasa a 59/59).
- Ambiente del menú: 26 brasas/polen cronológico a la deriva con parpadeo suave, marco ornamental de obsidiana/bronce con esquinas doradas y títulos con divisor forjado.
- Pestañas amplias `[ HÉROES Y PARTIDA ]` y `[ FORJA PERMANENTE ]` junto al botón de Ajustes, con la forja y las monedas conservadas entre expediciones.
- Tarjetas de héroe completas: sprite real tintado del héroe, nombre grande, descripción del estilo, arma inicial con icono, bonificaciones/penalizaciones en verde/rojo, estado (seleccionado/disponible/bloqueado), condición de desbloqueo o compra con monedas y CTA protagonista `INICIAR EXPEDICIÓN`.
- `createArcanaMedallion` y 6 emblemas vectoriales propios para los Pactos (rebote, corazón con nova, cristal, reloj con ecos, imán orbital y alambique con moneda).
- Ficha de Expedición en pausa con bloques `Progreso`, `Atributos activos` (incluye Pacto activo) y `Arsenal equipado` con iconos de armas y etiqueta de fusión.

### Modificado
- Tarjetas de Pacto Cronológico: medallón violeta en la parte superior, keycaps `[1]`/`[2]`/`[3]` en la esquina superior izquierda y título/descripción más grandes y contrastados; la disposición sigue siendo de 3 columnas en escritorio y apilada en móvil.
- Menú de pausa: acciones (Reanudar, Ajustes, Reiniciar partida, Menú principal) espaciadas en columna en escritorio y en fila compacta en móvil, con panel de contenido reorganizado a dos columnas o a bloques apilados según el espacio.

## 2026-12-10 00:45 — Pulido de Orbitales, controles de cartas, audio y HUD
### Añadido
- `core/orbitMotion`: matemática pura del arma orbital (escala de giro por cadencia, crecimiento 2→5 piedras y reparto del anillo interior inverso desde 4 piedras).
- `playArcanaOpen()` (acorde místico grave y cristalino al abrir el modal morado) y `playCardSelect()` (confirmación nítida al elegir carta en cualquier modal) en `AudioSystem`.
- Carta repetible `orbit_shard_rare` (`extraOrbitStone`) para sumar Piedras Orbitales hasta el tope de 5.
- 3 tests de `orbitMotion`: giro × cadencia y ×1.65 en frenesí, crecimiento de piedras y anillo interior contrarrotatorio; `npm test` pasa a 56/56.

### Modificado
- Piedras Orbitales: giro ligado al multiplicador de cadencia, impulso ×1.65 con estela dorada en Frenesí, daño base 9→16 y enfriamiento por enemigo 420→320 ms; el anillo interior cubre cuerpo a cuerpo y las estelas se emiten cada 45 ms para no saturar el pool de FX.
- Botón de Cataclismo reubicado al centro inferior con margen holgado, icono, porcentaje y `[E]` legibles, y su aviso tutorial anclado justo encima.
- `UIScene` permite A/D y ←/→ además de W/S en Subida de Nivel, Cofres y Pacto Cronológico.

### Corregido
- El aura tintada del arquetipo quedaba fija en (0, 0): ahora sigue al héroe en cada frame, su destello de aparición se desvanece en 420 ms y se oculta al morir, sin dejar marcas estáticas en el mapa.

## 2026-12-10 03:20 — Mini-jefes, Pactos Cronológicos y arquetipos jugables
### Añadido
- 3 mini-jefes de mitad de era (`mini_stone`, `mini_medieval`, `mini_future`): élite ×1.35, 3.5× HP, corona/aura violeta, ataque telegrafiado y Cofre Arcano garantizado al morir. `EraSystem` los invoca una vez al 50% del reloj y emite `MINI_BOSS_SPAWNED`.
- `arcanas.json` con 6 Pactos morados y efectos reales: Rebote Sísmico (1 rebote en bordes/obstáculos), Sobrecarga Vital (nova de 300 px al curarse al 100%), Pacto de Cristal (+55% daño/cadencia, −30% vida), Eco Temporal (20% de doble ráfaga), Imán Gravitacional (ralentiza un 40% a los enemigos cercanos al atraer gemas) y Alquimia Bélica (+15% daño por cada 200 monedas).
- Elección de 1 Pacto al empezar la partida y otro al abrir un Cofre Arcano, con modal violeta de borde brillante, aura mística y selección por clic, 1–3, W/S y Enter.
- `characters.json` con Viajero Cronológico (por defecto), Berserker Primitivo (era Medieval o 300 monedas; orbitales, +35% daño, +20% vida, −20% alcance) y Tecnomante (victoria final u oleada 3; +25% cadencia, +1 perforación, +25% carga de Ulti, −25% vida).
- Selector de arquetipos en `MenuScene` con estados bloqueado/comprado/seleccionado; `SaveSystem` persiste `selectedCharacter` y `unlockedCharacters` y desbloquea al avanzar de era, ganar o alcanzar la oleada 3.
- Tinte y aura por arquetipo en `Player`, reaplicados sobre la evolución visual de cada era.
- 10 tests nuevos de Pactos, modificadores de arquetipos y desbloqueos; `npm test` pasa a 53/53.

### Modificado
- `Chest` usa `kind: gold|final|arcane`; los cofres arcanos se tiñen de violeta y abren el modal de Pactos en lugar de las mejoras normales.
- `CombatSystem` centraliza el daño con `GameState.getDamageMultiplier()` (incluye Alquimia), aplica los efectos de los Pactos y ralentiza la IA cerca del campo magnético.
- `WaveSystem` reconoce mini-jefes (no bloquean la barra de jefe ni la victoria) y los recoloca si quedan lejos.
- `UIScene` muestra banner de mini-jefe y el nuevo modal de Pactos; `PROJECT_STATE.md` y `CHANGELOG.md` actualizados.

## 2026-12-10 02:05 — Sobrecarga Temporal, decisión post-victoria y estadísticas en pausa
### Añadido
- Modal post-victoria tras la reliquia del Núcleo Omega: **Reclamar Victoria** cierra la run con éxito y **Sobrecarga Infinita** conserva el build y continúa.
- `core/endless`: oleada nueva cada 45 s con HP, velocidad, jefes y cadencia escalados, +25% de oro por oleada y mezcla de enemigos/jefes de las tres eras.
- `SaveSystem.bestEndlessWave` y recompensas permanentes: +15% oro desde la oleada 3, +1 proyectil inicial desde la 5 y emblema **Crono-Maestro** desde la 10.
- HUD de Sobrecarga con oleada y tiempo, aviso `SOBRECARGA · Oleada N` y fila de oleada en el resumen final.
- Panel compacto en pausa con nivel, tiempo, bajas, daño, cadencia, velocidad, imán y armas/fusiones equipadas.
- Insignia `EMBLEMA CRONO-MAESTRO` en el menú principal al alcanzar la oleada 10.
- Tests de cadencia, escalado, oro y récords de Sobrecarga; `npm test` pasa a 43/43.

## 2026-12-10 01:10 — Ulti equilibrada, medallón táctil y zoom progresivo
### Añadido
- `core/ultimate`: el Cataclismo limita el daño a jefes al 22% de su vida máxima, aplica empuje reducido (420) y destruye todos los proyectiles enemigos en pantalla.
- `AudioSystem.playUltiReady`: arpegio cristalino de cuatro notas cuando el medallón llega al 100%.
- Tutorial único de la Ulti con `SaveSystem.hasSeenUltiTutorial`: aviso flotante sobre el botón la primera vez que carga, oculto al usarla por primera vez.
- `core/cameraZoom`: curva suave de alejamiento por nivel (1,0× en nivel 1 → 0,82× desde nivel 20) con suelo combinado de 0,75×.
- Tests de tope de daño de la Ulti, curva de zoom y persistencia del tutorial; `npm test` pasa a 38/38.
### Modificado
- Medallón de la Ulti a 74 px con icono de relámpago, porcentaje y tecla `[E]`, destello continuo dorado/cian y pulso al 100%.
- `GameScene` combina el zoom táctico de jefe/evento con el zoom por nivel sin bajar de 0,75×.

## 2026-12-10 00:45 — Jefes con patrones propios, arena despejada y orbitales destructivos
### Añadido
- Ataques exclusivos por jefe con aviso rojo/naranja en el suelo de 850 ms: Titán de Obsidiana (Golpe Sísmico y Lluvia de Magma), Señor de la Plaga (Nova de Esporas con 2 huecos y Charcos Malditos con 3 diablillos) y Núcleo Omega (Barrido Láser de 120° y Descarga de Misiles en cruz).
- `FxSystem.bossZone`, `bossBeam` y `bossImpact` con pools reutilizables (10 zonas y 4 haces) para telegrafiar y resolver los golpes sin crear objetos por frame.
- `AudioSystem.playBossDefeat`: fanfarria triunfal de metales y timbal que atenúa la música al 30% durante 1,2 s; se dispara al morir cualquier jefe.
- Tests de reducción de spawn con jefe activo y de colisión de esquirlas orbitales con rompibles; `npm test` pasa a 32/32.
### Modificado
- `WaveSystem` reduce el tope de enemigos normales al 25% y alarga el intervalo de spawn ×1,5 mientras haya un jefe de era vivo.
- Las Piedras Orbitales comprueban `propSpatialGrid` con enfriamiento por rompible y rompen tinajas, barriles y cápsulas al pasar.
- `enemies.json` declara `bossAbilities` y `bossAbilityIntervalMs` para los tres jefes; `Enemy` reinicia `bossAttackIndex` en cada spawn.

## 2026-12-10 00:10 — Presencia de eventos, frenesí visible y Ulti accesible en DEV
### Añadido
- `AudioSystem.playEventAlert`: impacto grave cinematográfico con sub-bass descendente, estruendo metálico y acorde de cuerno de guerra detunado, audible por encima de música y disparos.
- Portales de invocación en cada spawn de oleada (`FxSystem.eventPortal`): anillo de runa expansivo, pilar aditivo breve y ascuas, tintados en carmesí (Enjambre/Línea de Fuego), púrpura (Élite) y dorado (Horda Dorada) mediante el nuevo callback `onEventSpawn` de `WaveSystem`.
- Estandarte táctico de evento en el tercio superior: placa forjada con título y subtítulo, entrada con golpe de escala `Back.easeOut`, línea dorada animada con remate carmesí y salida limpia a los 1,8 s.
- Frenesí visible: aura ígnea pulsante y chispas ascendentes alrededor del sprite, pulso dorado en los bordes de pantalla al recogerlo y barra fina dorada con el tiempo restante bajo la barra de vida en mundo.
- Botón «Cargar Ulti 100%» en el bloque Estado de la pestaña DEV, con evento `DEBUG_CHARGE_ULTIMATE` atendido por `GameScene`.
- Test de reinicio de la Ulti tras `GameState.reset()`; `npm test` pasa a 29/29.

## 2026-12-09 23:59 — Ajustes persistentes y pestaña lateral de desarrollo
### Añadido
- `UserSettings` en `core/types` y `settings` en `SaveSystem`: música y efectos al 80%, números de daño, temblor de cámara y FPS activos, pestaña DEV desactivada; `updateSettings` sanea, redondea volúmenes a pasos del 10% y persiste al instante.
- `ui/SettingsModal.ts` reutilizable con estética obsidiana/bronce/oro: barras −/+ con porcentaje y prueba de sonido, interruptores `[ON]/[OFF]`, reset de progreso en dos pasos (conserva ajustes) y toggle de pestaña Desarrollador.
- Botón AJUSTES junto a JUGAR en `MenuScene` y entrada Ajustes en el menú de pausa de `UIScene`; Escape cierra el modal y devuelve a la pausa.
- Pestaña `[DEV]` plegable en el borde derecho de la partida, visible con `import.meta.env.DEV` o `devToolsEnabled`, con bloques Estado (Inmortalidad, Spawn, Curar 100% HP), Progresión (Nivel, Siguiente Era, Reloj 15m/90s, +500 monedas, Reset tienda) e Invocaciones (rompible, perk, cofre, jefe, +100 enemigos, limpiar enemigos).
- Tests de saneado, valores por defecto y persistencia de ajustes; `npm test` pasa a 28/28.

### Modificado
- `AudioSystem`: `musicGain` y `sfxGain` independientes bajo el maestro, escalados por los ajustes y afectados por el silencio global `M`.
- `FloatingTextSystem`, `GameScene` y `UIScene`: los números de daño, los temblores de cámara y el contador de FPS obedecen los interruptores en caliente.
- `EraSystem.forceNextEra` y `WaveSystem.clearEnemies` dan soporte a los atajos de la pestaña DEV.

## 2026-12-09 23:55 — Cataclismo Cronológico y evolución de era estilo Saiyan
### Añadido
- Medidor de últi 0–100 en `GameState` (`+0,6` por kill, `+0,4` por gema, `+6` por jefe) y medallón interactivo en el HUD inferior derecho con anillo de carga, atajo `E`, clic/táctil y pulso dorado al 100%.
- `CombatSystem.triggerUltimate`: onda expansiva que daña a todos los enemigos visibles (620 × multiplicador), resta un 35% de vida máxima a los jefes, los empuja con knockback 1150 y encadena cámara, sonido y FX.
- `FxSystem.ultimateShockwave`, `evolutionCharge` y `energyPillar`, más 8 pilares aditivos reutilizables; `AudioSystem.playUltimate`, `playEvolutionCharge` y `playEvolutionClimax`.
- Cinemática de evolución en `GameScene`: 1,3 s de zoom ×1,45 progresivo, vibración creciente, pilares/anillos/relámpagos dorados, destello, cambio al sprite de la era, onda que repele enemigos e invulnerabilidad de 1,6 s.
- Test del medidor de últi (carga por kills/gemas, tope y consumo único); `npm test` pasa a 26/26.

### Modificado
- `GameScene`: micro-slowmo de 150 ms al lanzar el Cataclismo y separación de FX (tiempo real) frente a simulación (tiempo ralentizado).
- `Player.setTransforming`: pose dorada sin parpadeo de invulnerabilidad durante la transformación.
- `core/constants`: eventos `ULTIMATE_REQUESTED` y `ULTIMATE_FIRED`.

## 2026-12-09 23:40 — Sin efectos duplicados y medallones en las cartas
### Añadido
- Medallón en la parte superior de cada carta de nivel/cofre: sprite real del arma con halo brillante para `unlockWeapon` e iconos vectoriales nítidos en `UpgradeIcons` (cadencia, curación, perforación y abanico de proyectiles) para el resto de estadísticas.
- Tests de deduplicación por efecto, del sello de era mientras el jefe vive (con stubs de `EraSystem`) y del debounce de `SaveSystem`; `npm test` pasa a 25/25.

### Modificado
- `GameState.rollUpgradeChoices`: además de bloquear ids repetidos, filtra por clave de efecto (`stat` + `weaponId`), así una tirada nunca ofrece dos cartas de Daño, dos de Cadencia ni dos del mismo arma mientras queden alternativas; solo repite efecto cuando el pool se agota.
- `UIScene.createUpgradeCard`: layout con medallón centrado arriba y textos reubicados; el respaldo geométrico se tiñe con el color de rareza.
- `tests/core.test.ts`: los tests de reparto de rarezas usan una estadística distinta por carta para seguir midiendo pesos, no deduplicación.

## 2026-12-09 23:20 — Rarezas reales, armas por era, relámpago quebrado y música audible
### Añadido
- `FxSystem.buildJaggedPath`: relámpago de varios segmentos aleatorios por salto, con doble trazo aditivo (halo de color + núcleo blanco) y destello de impacto en cada enemigo alcanzado.
- Reanudación explícita del audio en el primer gesto de `MenuScene` y `GameScene`, con resincronización del reloj musical al pasar el `AudioContext` a `running`.

### Modificado
- `GameState.rollUpgradeChoices`: vuelve a seleccionar rarezas por peso real y elimina el reparto garantizado de una común, una rara y una legendaria; mantiene el bloqueo de ids repetidos en la misma tirada.
- `upgrades.json`: `rarityWeights` a `72/22/6` (los cofres conservan `10/55/35`); `aura_medieval` queda para la Era Medieval y `chain_future` para la Era del Futuro, de modo que la Era de Piedra solo ofrece armas primitivas.
- `weapons.json`: radio de salto de la cadena reducido (`chain_future` 235 → 195, `chrono_storm` 290 → 245) para no limpiar enemigos fuera de pantalla.
- `AudioSystem`: bus de música a `0.6` con envolventes de arpegio, bajo y pad reforzadas; el volumen queda por debajo de los SFX y respeta el silencio.
- `CombatSystem.fireChain`: encadena el sonido eléctrico `playChainZap` con el nuevo relámpago.
- `tests/core.test.ts`: cubre el reparto ponderado, la re-normalización al agotarse una rareza y los pesos de cofre.

### Corregido
- La música procedural apenas se oía: el bus musical multiplicaba envolventes ya mínimas y el contexto podía seguir suspendido si la partida arrancaba antes de un gesto.

## 2026-12-09 22:10 — Sello de era por jefe, guardado agrupado y silencio unificado
### Añadido
- `AGENTS.md` con las reglas obligatorias de verificación, documentación, commit y push del repositorio.
- Aviso `DERROTA AL JEFE` en el HUD y campo `EraStatusSnapshot.bossGateActive`.

### Modificado
- `EraSystem`: al agotarse el reloj aparece el jefe de era y el avance queda congelado, también en la era final, hasta que ese jefe muera; el tiempo de espera cuenta para la puntuación.
- `WaveSystem.spawnBoss`: rechaza un segundo jefe mientras haya uno vivo.
- `SaveSystem`: `addCoins` agrupa el volcado a `localStorage` cada 1500 ms y `flush()` fuerza la escritura al pausar, comprar en la tienda o terminar la partida.
- `AudioSystem`: silencio único sobre las ganancias de música y efectos, omitiendo la programación de notas mientras está silenciado.

### Corregido
- Se podían acumular jefes de eras distintas al avanzar el reloj durante una pelea.
- Alternar el silencio podía dejar notas de música en cola y descompasar música y efectos.

## 2026-12-09 20:44 — Legibilidad, armas de era, fusiones y música procedural
### Añadido
- `FxSystem`: pool fijo de 200 partículas aditivas, anillos expansivos y rayos para impactos, muertes, estelas, fogonazos, auras y fusiones.
- Armas no proyectil en `weapons.json` y `CombatSystem`: `orbit_stone` (esquirlas orbitales con daño por contacto), `aura_medieval` (anillo de daño por tick) y `chain_future` (relámpago que salta entre enemigos), más sus cartas de desbloqueo.
- Fusiones anacrónicas en `fusions.json` + `GameScene`: `stone+laser → Cañón de Riel de Obsidiana`, `crossbow+aura_medieval → Guadaña de Ceniza`, `orbit_stone+chain_future → Tormenta Cronoeléctrica`; se comprueban al cambiar de era y al elegir mejora, con fanfarria, anillo y banner.
- Récords persistentes en `SaveSystem` v2 (`core/records.ts`): puntuación por tiempo/bajas/nivel/era con bonus por victoria, contador de partidas y victorias; insignia de récord en el menú y resumen con «¡Nuevo récord personal!».
- Música procedural por era en `AudioSystem` (arpegio, bajo y pad con scheduler de lookahead) y SFX nuevos `playKill`, `playChainZap`, `playFusion` y `playNewRecord`.
- Tests de reparto de rarezas, relleno sin duplicados, puntuación y récord persistente (`npm test` pasa a 19).

### Modificado
- `game.json`: mundo de diseño `1120×630` (zoom 1.71× en 1080p), límites `1.0–2.2`, jugador de `38 px`; `Enemy` aplica `1.18×` visual sobre el tamaño de configuración.
- `Player` y `Enemy`: animación procedural completa (idle con respiración, caminar con lean, squash al golpear, pop de aparición) y dos capas de silueta (contorno oscuro + borde claro) más sombra para despegar del suelo.
- `ObstacleSystem`: rocas dibujadas como formaciones de polígonos irregulares con facetas, grietas y guijarros; ruinas con ladrillos y borde roto; barreras con esquinas y núcleo.
- `PickupSystem`: valida los puntos de aparición contra la escenografía y empuja los rompibles fuera de rocas y muros (inicial, periódico y debug).
- `GameState.rollUpgradeChoices`: reparte una carta de cada rareza, baraja el orden y garantiza 3 cartas sin ids repetidos; las repetibles también cuentan para su rareza.
- `GameScene`: integra FX, valida props, arranca/cambia/para la música y envía el resumen con puntuación, récord y fusiones.
- `UIScene` y `MenuScene`: banner de evolución, récord visible y música ambiental.

### Corregido
- Enemigos y jugador se perdían contra el suelo: ahora hay contorno de alto contraste, sombra y un zoom mayor.
- Los rompibles aparecían dentro de las rocas y quedaban inaccesibles.
- Las tres cartas de subida de nivel podían repetir rareza o quedarse sin legendaria.
- `vitest` recogía tests de ejemplo de `.agents/skills`; `vitest.config.ts` limita la ejecución a `tests/`.

## 2026-12-09 14:42 — Escala de cámara por viewport y caminar procedural
### Añadido
- `resolveViewportZoomScale` y `computeWalkPose` en `src/core/math.ts`: zoom de cámara derivado del viewport (mundo visible de `1280×720` con límites `0.85–1.6`) y pose de paso procedural (bob, squash y fase por distancia recorrida).
- `.agents/rules/git-push.md`: regla permanente para commitear y subir cada cambio a GitHub, verificando el deploy de Pages.
- Tests de zoom de viewport (`1920×1080 → 1.5`, recorte de límites) y de pose de caminar (`npm test` pasa a 14 tests).

### Modificado
- `game.json` y `GameConfig.camera`: nuevas claves `designWidth`, `designHeight`, `minViewportScale` y `maxViewportScale`; el zoom táctico (`normal/event/boss`) se multiplica sobre la escala de viewport.
- `Enemy` y `Player`: el sprite se voltea con `flipX`, bota y se deforma según la distancia recorrida; el tamaño está cacheado y respeta el énfasis de telegráfico y el escalado de eventos.
- `CombatSystem`, `WaveSystem` y `GameScene`: `syncSprite(dtMs)` sustituye a la rotación por `atan2`, y el zoom de muerte se recalcula sobre la nueva base.

### Corregido
- Los enemigos ya no giran sobre su propio eje al perseguir al jugador: el arte está dibujado de frente y ahora se orienta volteando el sprite.
- En monitores grandes el personaje y los enemigos se veían demasiado pequeños; el mundo visible vuelve al tamaño de diseño y los sprites se amplían hasta `1.6×`.

## 2026-12-09 — Escenarios con colisión y arte completo del juego
### Añadido
- `src/core/obstacles.ts` y `src/systems/ObstacleSystem.ts`: escenarios deterministas por chunk de `512 px` con densidad, forma y paleta por era (`rock` en Piedra, `ruin` en Medieval, `barrier` en Futuro), esfera segura de `210 px` alrededor de `(0, 0)` para no nacer atrapado y dibujo únicamente de los chunks visibles.
- 35 sprites PNG con alfa real en `public/assets/entities/`, `props/` y `weapons/`, más `scripts/build-sprites.mjs` (dev-dependency `sharp`) que recorta el fondo magenta, sangra el color de borde y reescala a lienzo cuadrado.
- Tests de escenarios: determinismo por semilla, ausencia de muros en el origen y resolución círculo-rectángulo (`npm test` pasa a 9 tests).

### Modificado
- `GameScene`, `CombatSystem`, `WaveSystem` y `Player.setPosition`: la escenografía bloquea al jugador, desliza a los enemigos fuera de los muros y detiene proyectiles propios y enemigos; los spawns buscan un punto libre cercano en vez de aparecer dentro de un muro.
- `src/config/eras.json` y `EraConfig`: nuevo bloque `obstacles` (densidad, forma y colores) por era.
- `PROJECT_STATE.md`: inventario de assets actualizado a 38 PNG (`953 KB`) y pendientes de verificación cerrados.

### Corregido
- Test de XP: el nivel 1 cuesta 7 XP, así que 20 XP dejan 13 de sobrante en el nivel 2 (la aserción previa esperaba 4).

## 2026-12-09 — Merge de loot acotado, spawn por arquetipo y despliegue en GitHub Pages
### Añadido
- `tests/core.test.ts` y script `npm test` con `vitest`: cubren la curva de XP, el consumo de subida de nivel con XP sobrante, el arrastre fraccional de monedas, la garantía de 3 cartas de mejora y la persistencia/saneado de `SaveSystem`.
- Workflow `.github/workflows/deploy.yml` (build con `npm run build` + `actions/deploy-pages`) y `.gitignore` con `node_modules/` y `dist/` para publicar el juego en GitHub Pages en cada push a `main`.

### Modificado
- `WaveSystem`: los pesos de spawn pasan a un mapa por arquetipo (`chaser` 52, `shooter` 22, `charger` 14) con respaldo `20` en lugar de depender del índice del enemigo dentro de `era.enemyIds`.
- `PROJECT_STATE.md`: inventario de `public/assets/` ajustado al contenido real del repositorio (solo `floors/`) eliminando la referencia a `asset_report.py`.

### Corregido
- `PickupSystem`: el merge de gemas y monedas por desbordamiento se limita a `140 px`, así el botín ya no se fusiona con el objeto activo más cercano de todo el mapa.
- `WaveSystem.getActiveBoss()`: prioriza al jefe final sobre jefes de era antiguos, de modo que el HUD y la victoria siguen al objetivo correcto.

## 2026-12-02 11:26 — Texturas de suelo 128×128 para las tres eras
### Modificado
- `public/assets/floors/` (`stone.png`, `medieval.png`, `future.png`): redimensionados e integrados a `128×128` px exactos con interpolación Nearest Neighbor (`NEAREST`) y codificación PNG `RGB` optimizada (`39 471 B`, `29 575 B` y `30 465 B`; `99 511 B` en total frente a los ~`6,63 MB` previos), convirtiendo el JPEG de `medieval.png` a PNG real y asegurando un manifiesto `public/assets/` libre de originales sin procesar.
- `PROJECT_STATE.md`: actualizado el inventario de `public/assets/floors/` con su peso verificado y ajustado el pendiente a los 35 PNG transparentes restantes.

## 2026-12-02 09:54 — Evolución visual del jugador por era
### Añadido
- Campo opcional `playerSpritePath` en `EraConfig` (`src/core/types.ts`) y en `src/config/eras.json` apuntando a `public/assets/entities/player_stone.png`, `public/assets/entities/player_medieval.png` y `public/assets/entities/player_future.png` (`64×64`).
- Método `Player.applyEraSprite()` con cadena de respaldo automática: sprite de era -> `game.json -> player.spritePath` (`player.png`) -> cuadrado base tintado sin 404.

### Modificado
- `BootScene.ts`: precarga `era.playerSpritePath` desde `virtual:public-assets` cuando el PNG existe en `public/assets/entities/`.
- `EraSystem.ts` y `GameScene.ts`: actualización automática de la textura del jugador al iniciar la partida, avanzar de era naturalmente, usar el salto directo `[Dev]` o reiniciar con `EraSystem.reset()`.

## 2026-12-02 00:07 — Cámara con zoom táctico por estados y cobertura proporcional
### Añadido
- Configuración discreta en `src/config/game.json` (`camera`: `normalZoom: 1`, `eventZoom: 0.9`, `bossZoom: 0.84`, `zoomLerp: 0.025`) y sus campos en `src/core/types.ts`.
- Marca discreta `Enemy.isEventEnemy`, método `WaveSystem.getTacticalCombatState()` (`boss` > `event` > `normal`) y función `resolveTacticalZoomMultiplier()` en `GameScene.ts` (congelado automático cuando `player.isDying` es `true`).

### Modificado
- `GameScene.ts`: interpolación suave independiente de FPS (`frameRateIndependentLerp`) del zoom táctico multiplicado por `getRenderDpr()`.
- `InfiniteGridSystem.ts`, `WaveSystem.ts` y `PickupSystem.ts`: área de cobertura del suelo (`TileSprite` y cuadrícula) y radios/márgenes de spawn y reciclaje ajustados mediante `1 / camera.zoom` para eliminar bordes negros o apariciones dentro del encuadre al alejar la cámara.

## 2026-12-02 00:02 — Nitidez HiDPI (tope 2×) y corrección de divisores en cabeceras
### Añadido
- Utilidades `getRenderDpr()`, `getLogicalViewport()` y `syncUiCameraForDpr()` en `src/ui/theme.ts` con tope estricto `MAX_RENDER_DPR = 2` (`Math.min(window.devicePixelRatio || 1, 2)`).

### Modificado
- `main.ts`: escalado HiDPI controlado (`Phaser.Scale.NONE`, `zoom: 1 / dpr`, tamaño físico `css * dpr` y `render.antialiasGL: true`) con listener en `resize`, `orientationchange` y `visualViewport`.
- `MenuScene.ts`, `UIScene.ts`, `GameOverScene.ts`, `FloatingDamageText.ts`, `InfiniteGridSystem.ts`, `GameScene.ts` y `DebugPanel.ts`: uso de coordenadas lógicas de viewport/cámara con zoom `dpr` y `resolution: dpr` en todos los textos para lograr nitidez nativa sin multiplicar por 9 el coste GPU en pantallas `3x`.

### Corregido
- Solapamiento entre la regla divisora dorada con rombo central y el subtítulo o título en la cabecera de `MenuScene.ts` (especialmente en móvil vertical donde coincidía en `titleY + 24`) mediante cálculo explícito de `dividerY` y `subtitleY` en `computeMenuShopLayout`.
- Espaciado vertical ajustado en los encabezados de los modales de pausa y subida de nivel en `UIScene.ts` y en el panel de `GameOverScene.ts` para evitar roces del divisor con títulos y subtítulos.

## 2026-12-01 23:50 — Rediseño MenuScene (`unslop`) y ampliación de DebugPanel
### Añadido
- Módulo `src/ui/UpgradeIcons.ts` con medallones octogonales vectoriales en `Phaser.Graphics` (cero emojis) para las 5 mejoras permanentes: corazón con `+` verde (`maxHp`), espada con destello carmesí (`damage`), bota alada en impulso (`moveSpeed`), imán de herradura bicolor (`magnetRadius`) y pila de monedas brillante (`coinGain`).
- Controles en `DebugPanel.ts` (exclusivo de `import.meta.env.DEV`) y eventos `GAME_EVENTS`: `Inmortalidad [ON/OFF]`, `Spawn Enemigos [ON/OFF]`, spawners cercanos (`Invocar Caja Rompible`, `Soltar Perk Aleatoria`, `Invocar Cofre Dorado`), y progresión (`Subir Nivel (+1)`, `+500 Monedas`, `Resetear Tienda`).
- Hooks de sistema aislados sin dependencias de UI: `Player.godMode`, `WaveSystem.setAutoSpawnEnabled`, `PickupSystem.spawnBreakablePropNearPlayer` y `SaveSystem.resetShopUpgrades`.

### Modificado
- `MenuScene.ts`: redistribución vertical y horizontal hasta `1232 px` para eliminar el espacio vacío inferior en escritorio manteniendo compatibilidad total en móviles/pantallas bajas, barra divisoria bronce en `Forja permanente`, tarjetas con medallón izquierdo, barra segmentada de niveles y botones de compra en 3 estados bien diferenciados (asequible dorado, bloqueado apagado y nivel máximo).
- `DebugPanel.ts`: reorganización compacta en 2 columnas con autoescalado a viewport y caché de renderizado para evitar actualizaciones de texto innecesarias por fotograma.

## 2026-12-01 23:40 — Escasez de rompibles y reparto de drops 75/25
### Añadido
- Método `PickupSystem.handlePropBrokenDrop` con reparto configurable (`75%` 2–3 gemas de XP o monedas sueltas y `25%` perk mayor de `pickups.json`).

### Modificado
- `pickups.json`: reducido `propsSettings.maxActive` a `14`, `initialCount` a `1`, aumentado `spawnIntervalMs` a `7000` y fijado `dropChance` de perk mayor en `0.25` manteniendo `enemyDropChance` en `0.015`.
- `PickupSystem.spawnInitialProps` y `GameScene.ts`: generan el rompible inicial fuera del borde visible de cámara y muestran los textos limpios `IMÁN TOTAL`, `FRENESÍ`, `+40 HP` / `+25 XP` y `+25 ORO`.
- `eras.json`: unificado el primer evento aleatorio en `35000–45000 ms`.

## 2026-12-01 23:31 — Perks reparados, audio en cofres/legendarias, eventos de oleada y progresión
### Añadido
- Sistema de oleadas aleatorias periódicas cada 35–45 s en `eras.json` y `WaveSystem.ts`: `Enjambre`, `Escuadrón de Élite` (+50% HP y doble XP/monedas), `Línea de Fuego` y `Horda Dorada` (drop garantizado de monedas), junto con `GAME_EVENTS.EVENT_WAVE_STARTED`, aviso discreto en `UIScene` y alerta sonora `playEventAlert()` en `AudioSystem`.
- Desbordamiento a `+25 XP` cuando el jugador recoge una curación (`heal_food`) estando al 100% de HP, y soporte de `Enemy.applyEventModifiers` para tintado/escala y drops especiales de oleada.
- Sonidos `playChestStep()` al avanzar de recompensa 1 a 2 en cofres y `playLegendaryAppear()` cuando aparece alguna carta legendaria en `UIScene`.

### Modificado
- `WorldPickup.ts`, `pickups.json` (`heal_food` a `40` HP / `overflowXp: 25`) y `GameScene.ts` para garantizar los textos flotantes (`+40 HP`, `+25 XP`, `¡IMÁN TOTAL!`, `¡FRENESÍ!`, `+25 ORO`) y el disparo constante de `playWorldPickup(effect)`.
- `WaveSystem.ts` y `game.json` (`despawnDistanceMultiplier: 1.42`, `reclaimDistantNormalEnemies`) para reciclar enemigos lejanos proactivamente antes de saturar `maxAutoEnemies`.
- Reajuste de la curva de XP (`GameState.computeXpForNextLevel`: `7` XP inicial, escalado ágil 1–8 y pendiente progresiva desde nivel 9) junto con `maxHpCap: 240` y mayor escalado enemigo en `game.json`/`eras.json`.

### Corregido
- Fallo en `PickupSystem.updateMagneticPool` que devolvía los `WorldPickup`, `XPGem` y `Coin` al `ObjectPool` (`deactivate()`) antes de ejecutar `onCollect`, perdiendo `configRef` y valores fusionados al recogerlos.

## 2026-12-01 22:46 — Pickups diferenciados, audio dedicado, apertura de cofres y fuego legendario
### Añadido
- Módulo `src/ui/LegendaryCardAura.ts` con lenguas de fuego dorado por senos superpuestos en `Graphics` y ascuas ascendentes en modo aditivo (`ADD`), destruido explícitamente al cerrar o reconstruir el modal de mejoras.
- Secuencia de apertura de cofres de 0,9 s en `UIScene` (`startChestSequence`): bloqueo de daño temporal al jugador (`Player.grantInvulnerability`), cofre ampliándose con vibración creciente, destello dorado expansivo, 24 partículas doradas y sacudida ligera de cámara antes de mostrar las 2 recompensas.
- Sonidos procedurales diferenciados en `AudioSystem`: rotura de objeto (`playPropBreak` con ruido filtrado), curación en acorde ascendente cálido, barrido electromagnético para Imán Total, pulsos energéticos para Frenesí, cascabel metálico para oro y fanfarria multi-tiempo en `playChestOpen()`.
- Texturas procedurales distintivas en `BootScene` (`pickup-heal`, `pickup-magnet`, `pickup-frenzy`) y anillo pulsante en `WorldPickup` y `Chest` (`ADD`).

### Modificado
- `pickups.json` (`size: 34`, `radius: 18` y nuevos `textureKey`), `PickupSystem.ts` (atracción acelerada 2,5× durante Imán Total para todas las gemas y monedas) y `CombatSystem.ts` (reducción inmediata del enfriamiento pendiente al activar Frenesí).
- `GameScene.ts` para reproducir `playPropBreak()` al destruir rompibles y otorgar invulnerabilidad temporal al recoger un cofre.

## 2026-12-01 22:07 — Arreglo de cartas invisibles y manifiesto PixelLab
### Modificado
- `animateStaggeredEntrance` en `src/ui/theme.ts` y llamadas en `UIScene.ts`, `MenuScene.ts` y `GameOverScene.ts` para usar animación sutil de escala (`0.96 -> 1`) manteniendo siempre `alpha: 1` sin desplazamientos ni fades ocultos.
- Documentación de medidas PixelLab en `PROJECT_STATE.md` diferenciando `128x128` (suelos), `64x64` (jugador/jefes), `32x32` (enemigos/props) y `16x16` (armas, gema XP y moneda).

### Corregido
- Bug en `UIScene.ts` donde las cartas de subida de nivel podían quedar invisibles (`alpha: 0`) si `refreshCardFocusVisuals` interrumpía el tween inicial de entrada al mover el puntero o pulsar teclas.

## 2026-12-01 21:48 — Preparación de Fase 5 (Arte y suelos por era)
### Añadido
- Carpetas `public/assets/floors/`, `public/assets/entities/`, `public/assets/weapons/` y `public/assets/props/` listas para los 35 PNG de la Fase 5 (presupuesto < 8 MB).
- Soporte de suelos repetibles con `Phaser.GameObjects.TileSprite` y transición progresiva de opacidad entre eras en `InfiniteGridSystem` y `EraSystem`, conservando la cuadrícula procedural como respaldo automático si falta el PNG.
- Especificación exacta de nombres de archivo y dimensiones en píxeles (`128x128`, `64x64`, `32x32`) dentro de `PROJECT_STATE.md`.

### Modificado
- Rutas `spritePath` en `game.json` (`player`, `xpGems`, `coins`, `chest`), `enemies.json`, `weapons.json` y `pickups.json` normalizadas hacia `public/assets/...`, junto con `EraConfig.floorSpritePath?` en `types.ts`.
- `BootScene`, `Player`, `XPGem`, `Coin` y `Chest` para precargar y resolver texturas personalizadas mediante `resolveSpriteVisual` sin errores 404.

## 2026-12-01 21:33 — Acceso remoto por túnel en Vite
### Modificado
- Habilitado `allowedHosts: true` dentro de `server` en `vite.config.ts` para permitir el acceso mediante URL externa de túnel.

## 2026-12-01 20:36 — Separación documental e historial CHANGELOG
### Añadido
- Archivo `CHANGELOG.md` en la raíz con el historial reconstruido de bloques completados desde Hito 1 hasta la fecha.

### Modificado
- Regla permanente `.agents/rules/project-state.md` para exigir la actualización separada de `PROJECT_STATE.md` (estado técnico vigente ≤ 150 líneas) y `CHANGELOG.md` (historial legible ordenado de más reciente a más antiguo).
- Listado de archivos raíz en `PROJECT_STATE.md` incorporando `CHANGELOG.md` e `index.html`.

## 2026-12-01 20:21 — Rompibles, pickups de mapa y navegación en pausa
### Añadido
- Entidades con pooling `BreakableProp` (límite estricto de 40) y `WorldPickup` junto con `src/config/pickups.json` para props por era y drops (`Ración de Vida`, `Imán Total`, `Frenesí` +50% cadencia durante 8 s con barra HUD y `Cofre de Oro`).
- Tres mejoras ilimitadas (`repeatable: true`) en `src/config/upgrades.json` (`+25 Curación inmediata`, `+15 Monedas`, `+10% Poder ofensivo`).
- Navegación por teclado (`W`/`S`, flechas y `Enter`/`Espacio`) sincronizada con el puntero en el menú de pausa (`UIScene`).

### Modificado
- `PickupSystem` y `CombatSystem` para generar y reciclar props por distancia², detectar colisiones proyectil-prop mediante `SpatialGrid` dedicada y aplicar el multiplicador temporal de Frenesí.
- `GameState`, `BootScene`, `AudioSystem`, `FloatingTextSystem` y `UIScene` para soportar el estado de Frenesí, efectos sonoros/textos propios de pickups y guardado de monedas al elegir mejoras repetibles.

### Corregido
- Bloqueo o escasez de cartas en el modal de subida de nivel cuando se agotaban las mejoras con tope: `GameState.rollUpgradeChoices` rellena automáticamente hasta garantizar 3 opciones.

## 2026-12-01 14:30 — Rediseño visual (`unslop`) y secuencia de muerte
### Añadido
- Secuencia de muerte de 1,1 s antes de la derrota: bloqueo total de daño y controles (`isDying`), congelación breve de impacto (120 ms), cámara lenta, zoom, explosión de 16 fragmentos geométricos, sonido descendente y fundido oscuro.
- Fuentes tipográficas `Cinzel` y `Plus Jakarta Sans` en `index.html` y paleta Obsidiana / Bronce / Oro en `src/ui/theme.ts`.

### Modificado
- Rediseño completo de `MenuScene`, `UIScene` y `GameOverScene` sustituyendo botones planos, emojis y texto monoespaciado genérico por superficies biseladas e iconos vectoriales.

## 2026-12-01 14:16 — Menú responsivo y precarga opcional de sprites
### Añadido
- Plugin `publicAssetsManifestPlugin` (`virtual:public-assets`) en `vite.config.ts` y campos opcionales `spritePath` en `enemies.json` y `weapons.json` con respaldo automático a texturas geométricas en `BootScene` sin errores 404.

### Modificado
- Layout dinámico en `MenuScene` (`computeMenuShopLayout` en rejilla 3+2 y modo compacto para pantallas de poca altura) evitando recortes en la tienda permanente.

## 2026-12-01 14:09 — Documentación técnica inicial
### Añadido
- Regla permanente `.agents/rules/project-state.md` y archivo técnico inicial `PROJECT_STATE.md`.

## 2026-12-01 13:51 — Fase 4: Feedback de daño, monedas y tienda permanente
### Añadido
- Sistema `SaveSystem` en `localStorage`, entidad `Coin` con fusión por umbral y soltura de oro desde enemigos y jefes.
- `MenuScene` y `src/config/metaUpgrades.json` con tienda permanente de 5 mejoras (`+Vida Base`, `+Daño Base`, `+Velocidad`, `+Imán`, `+Ganancia Monedas`) y botón `JUGAR`.
- Feedback de daño al jugador: barra de vida en mundo (verde/amarilla/roja), invulnerabilidad temporal (400 ms) con parpadeo, número `-X` rojo, viñeta roja en bordes y sonido grave.

## 2026-12-01 13:28 — Reciclaje por distancia y spawn direccional
### Añadido
- Parámetros `despawnDistanceMultiplier` (`1.65`) y `directionalSpawnBias` (`0.68`) en `src/config/game.json`.

### Modificado
- `WaveSystem` recicla enemigos normales lejanos mediante distancia², reposiciona jefes activos frente al avance del jugador y sesga el spawn hacia la dirección de movimiento.

## 2026-12-01 13:04 — Corrección de inicialización en CombatSystem
### Modificado
- Constructor de `CombatSystem` refactorizado a objeto de configuración en `CombatSystem.ts` y `GameScene.ts`.

### Corregido
- Error `this.spatialGrid.clear is not a function` que provocaba pantalla negra tras desajuste de orden de argumentos y caché HMR.

## 2026-12-01 12:53 — Fase 3: Variedad de enemigos, Jefes de Era y Cofres
### Añadido
- Arquetipos Tirador (pool propio de 80 proyectiles y destello previo) y Embestidor (carga tras aviso) con límite `maxConcurrent` por tipo en `enemies.json` y `WaveSystem`.
- Jefes por Era con barra superior en HUD y cofre `Chest` con doble selección de mejoras y victoria al derrotar al jefe final.

### Modificado
- `CombatSystem`, `Enemy` y `SpatialGrid` con mayor fuerza de separación entre vecinos y modos de persecución variados (directa, intercepción y flanqueo) para evitar apelotonamiento.

## 2026-12-01 11:36 — Fase 2: Game Feel, Audio procedural y balanceo
### Añadido
- `AudioSystem` con Web Audio API nativa sin archivos externos (disparo, impacto, gemas, nivel, cambio de era y control de silencio con `M`).
- Números de daño flotantes (`FloatingDamageText` + `FloatingTextSystem`) con `ObjectPool` estricto de 40 instancias, retroceso (`knockback`) en impactos y temblor de cámara en eventos clave.

### Modificado
- Topes de mejora para vida máxima, velocidad e imán en `game.json`, `GameState` y `PickupSystem`, junto con escalado progresivo de vida y velocidad enemiga por minuto y cambio de era.

## 2026-12-01 11:13 — Navegación en subida de nivel y DebugPanel aislado
### Añadido
- `src/ui/DebugPanel.ts` cargado dinámicamente solo bajo `import.meta.env.DEV` con selector de Era, invocación de Jefe, alternancia 15m/90s y ráfaga de enemigos.
- Selección de cartas en subida de nivel con `W`/`S`, flechas y `Enter`/`Espacio` además de `1–3` y puntero, con bloqueo de seguridad de 200 ms.

### Modificado
- Extraídos de `UIScene` los controles exclusivos de desarrollo.

## 2026-12-01 10:55 — Hito 4: Sistema de Eras, rarezas y Game Over
### Añadido
- `EraSystem` y `src/config/eras.json` (Piedra, Medieval y Futuro; 15 min / modo rápido 90 s), armas adicionales (`crossbow` y `laser`) y enemigos por era en JSON.
- Sistema de rarezas (`common`, `rare`, `legendary`), mejoras de proyectil adicional y perforación en `upgrades.json`, y escena `GameOverScene`.

### Modificado
- Suavizada la curva de XP inicial (niveles 1–10) en `GameState` y transición gradual de color del fondo y cuadrícula en `InfiniteGridSystem`.

## 2026-12-01 10:35 — Hito 3: Bucle de XP, subida de nivel y pausa
### Añadido
- `GameState`, `XPGem` (pool de 300 gemas con fusión al superar 200 activas) y `PickupSystem` con radio de imán.
- Modal de subida de nivel con 3 mejoras aleatorias (`src/config/upgrades.json`) y menú de pausa en `UIScene` (`ESC`, `P`, botón superior y pérdida de foco).

### Corregido
- Soporte táctil y bloqueo de gestos del navegador (`touch-action: none` en `index.html`, `activePointers: 3` en `main.ts`) y reinicio limpio de teclas/punteros en eventos `blur` y `visibilitychange`.

## 2026-12-01 10:00 — Hito 2: Combate automático y pools espaciales
### Añadido
- `ObjectPool` (pre-alocación de 500 enemigos y 300 proyectiles) y `SpatialGrid` para colisiones círculo-círculo y búsqueda de objetivo por distancia² sin `Math.sqrt` (`src/core/math.ts`).
- `Enemy`, `Projectile`, `WaveSystem`, `CombatSystem`, `src/config/enemies.json` y `src/config/weapons.json`.

### Modificado
- `InputSystem` acepta también las flechas de dirección bloqueando el desplazamiento de página del navegador.

## 2026-12-01 09:51 — Hito 1: Base técnica, mapa infinito y controles
### Añadido
- Proyecto base con Vite, TypeScript y Phaser 3.90.0 organizado en `config/`, `core/`, `entities/`, `systems/` y `scenes/`, configurado desde `src/config/game.json`.
- `BootScene` (generación de texturas blancas en memoria), `GameScene`, `InfiniteGridSystem`, `Player`, `InputSystem` (WASD + joystick táctil dinámico), cámara de seguimiento suave y contador de FPS en `UIScene`.
