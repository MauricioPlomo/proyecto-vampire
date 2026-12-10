import Phaser from 'phaser';

export const UI_FONTS = {
  DISPLAY: '"Cinzel", Georgia, "Times New Roman", serif',
  BODY: '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif',
} as const;

export const UI_EASE = 'Cubic.easeOut';

const DEFAULT_MAX_RENDER_DPR = 2;
const HARD_MAX_RENDER_DPR = 3;

/**
 * Render cap in device pixels per CSS pixel. The default stays at 2 because the
 * fill-rate budget on 3x phones was the limiting factor; `?renderDpr=3` opts in
 * per device when the panel can afford the extra pixels.
 */
export const MAX_RENDER_DPR = resolveMaxRenderDpr();

function resolveMaxRenderDpr(): number {
  if (typeof window === 'undefined') {
    return DEFAULT_MAX_RENDER_DPR;
  }
  const override = Number(new URLSearchParams(window.location.search).get('renderDpr'));
  if (!Number.isFinite(override) || override <= 0) {
    return DEFAULT_MAX_RENDER_DPR;
  }
  return Math.min(HARD_MAX_RENDER_DPR, Math.max(1, override));
}

/** Returns display pixel ratio capped by MAX_RENDER_DPR to keep the GPU fill rate in budget. */
export function getRenderDpr(): number {
  if (typeof window === 'undefined') {
    return 1;
  }
  const raw = Number(window.devicePixelRatio);
  if (!Number.isFinite(raw) || raw < 1) {
    return 1;
  }
  return Math.min(raw, MAX_RENDER_DPR);
}

/**
 * Integer CSS box plus the backing-store size for it. The canvas CSS size is
 * always a whole number of CSS pixels and the buffer is `css * dpr`, so the UI
 * camera never sits on a subpixel offset that would resample every glyph.
 */
export function computeCanvasBuffer(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
): { cssWidth: number; cssHeight: number; bufferWidth: number; bufferHeight: number; zoom: number } {
  const width = Math.max(1, Math.round(cssWidth));
  const height = Math.max(1, Math.round(cssHeight));
  const bufferWidth = Math.max(1, Math.round(width * dpr));
  const bufferHeight = Math.max(1, Math.round(height * dpr));
  return {
    cssWidth: width,
    cssHeight: height,
    bufferWidth,
    bufferHeight,
    zoom: width / bufferWidth,
  };
}

/** Returns CSS logical viewport dimensions derived from the buffer and its CSS zoom. */
export function getLogicalViewport(
  scale: Phaser.Scale.ScaleManager,
  dpr = getRenderDpr(),
): { width: number; height: number; dpr: number } {
  const zoom = scale.zoom > 0 ? scale.zoom : 1 / dpr;
  return {
    width: Math.max(1, Math.round(scale.width * zoom)),
    height: Math.max(1, Math.round(scale.height * zoom)),
    dpr,
  };
}

/**
 * Syncs a fixed UI camera zoom and scroll offset so logical CSS coordinates map
 * crisply onto HiDPI buffers. `roundPixels` snaps each label to a whole device
 * pixel: with fractional layouts (half of an odd width, centred copy) the glyph
 * atlas would otherwise be sampled between texels.
 */
export function syncUiCameraForDpr(
  scene: Phaser.Scene,
): { width: number; height: number; dpr: number } {
  const viewport = getLogicalViewport(scene.scale);
  const cam = scene.cameras?.main;
  if (cam) {
    cam.roundPixels = true;
    cam.setZoom(viewport.dpr);
    cam.setScroll(
      -(viewport.width * (viewport.dpr - 1)) / 2,
      -(viewport.height * (viewport.dpr - 1)) / 2,
    );
  }
  return viewport;
}

export const UI_THEME = {
  // Warm Obsidian neutral ramp
  voidBg: 0x0b0a09,
  voidBgHex: '#0b0a09',
  surfaceBg: 0x12100e,
  surfaceBgHex: '#12100e',
  cardBg: 0x191613,
  cardBgHex: '#191613',
  raisedBg: 0x231f1a,
  raisedBgHex: '#231f1a',
  activeBg: 0x2c2620,
  scrimBg: 0x090807,

  // Three text roles
  textPrimary: '#f2ece1',
  textPrimaryNum: 0xf2ece1,
  textSecondary: '#b8ae9c',
  textSecondaryNum: 0xb8ae9c,
  textMuted: '#7e7567',
  textMutedNum: 0x7e7567,
  textDark: '#14110e',

  // Bronze & Evolutionary Gold accents
  bronze: 0x9b703c,
  bronzeHex: '#9b703c',
  bronzeMuted: 0x5c462b,
  gold: 0xdba646,
  goldHex: '#dba646',
  goldHover: 0xe8b95b,
  goldPressed: 0xc28f34,
  goldBrightHex: '#efc368',

  // Toned semantic accents
  positive: 0x4fb37f,
  positiveHex: '#4fb37f',
  negative: 0xd9534f,
  negativeHex: '#d9534f',
  verdigris: 0x4ca69a,
  verdigrisHex: '#4ca69a',
} as const;

export interface CraftedRectStyle {
  fillColor: number;
  fillAlpha?: number;
  strokeColor?: number;
  strokeAlpha?: number;
  strokeWidth?: number;
  radius: number;
  topHighlightAlpha?: number;
}

/**
 * Draws a rounded crafted UI surface with subtle hairline border and optional
 * top inner bevel highlight (zero neon glow or gradient slop).
 */
export function drawCraftedSurface(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  width: number,
  height: number,
  style: CraftedRectStyle,
): void {
  const left = x - width / 2;
  const top = y - height / 2;
  const radius = Math.max(4, Math.min(style.radius, Math.floor(Math.min(width, height) / 2)));

  g.clear();
  g.fillStyle(style.fillColor, style.fillAlpha ?? 1);
  g.fillRoundedRect(left, top, width, height, radius);

  if (style.strokeColor !== undefined && (style.strokeAlpha ?? 0) > 0) {
    g.lineStyle(style.strokeWidth ?? 1, style.strokeColor, style.strokeAlpha ?? 0.1);
    g.strokeRoundedRect(left, top, width, height, radius);
  }

  const hlAlpha = style.topHighlightAlpha ?? 0.08;
  if (hlAlpha > 0 && width > radius * 2 + 4) {
    g.lineStyle(1, UI_THEME.textPrimaryNum, hlAlpha);
    g.lineBetween(left + radius, top + 1, left + width - radius, top + 1);
  }
}

export interface CraftedButtonOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  variant: 'primary' | 'secondary' | 'danger';
  fontSize?: number;
  radius?: number;
  onClick: () => void;
}

/**
 * Creates a rounded crafted button inside a Container with clean hover/press feedback.
 */
export function createCraftedButton(
  scene: Phaser.Scene,
  opts: CraftedButtonOptions,
): Phaser.GameObjects.Container {
  const radius = opts.radius ?? 8;
  const container = scene.add.container(opts.x, opts.y);

  const palette =
    opts.variant === 'primary'
      ? {
          baseFill: UI_THEME.gold,
          hoverFill: UI_THEME.goldHover,
          stroke: UI_THEME.textPrimaryNum,
          strokeAlpha: 0.28,
          textColor: UI_THEME.textDark,
          topHighlight: 0.28,
        }
      : opts.variant === 'danger'
        ? {
            baseFill: 0x3a1c1a,
            hoverFill: 0x4d2522,
            stroke: UI_THEME.negative,
            strokeAlpha: 0.35,
            textColor: UI_THEME.textPrimary,
            topHighlight: 0.08,
          }
        : {
            baseFill: UI_THEME.raisedBg,
            hoverFill: UI_THEME.activeBg,
            stroke: UI_THEME.textPrimaryNum,
            strokeAlpha: 0.12,
            textColor: UI_THEME.textPrimary,
            topHighlight: 0.08,
          };

  const surface = scene.add.graphics();
  const drawState = (fill: number) => {
    drawCraftedSurface(surface, 0, 0, opts.width, opts.height, {
      fillColor: fill,
      strokeColor: palette.stroke,
      strokeAlpha: palette.strokeAlpha,
      strokeWidth: 1,
      radius,
      topHighlightAlpha: palette.topHighlight,
    });
  };
  drawState(palette.baseFill);

  const hitZone = scene.add
    .zone(0, 0, opts.width, opts.height)
    .setInteractive({ useHandCursor: true });

  const label = scene.add
    .text(0, 0, opts.label, {
      fontFamily: UI_FONTS.BODY,
      fontSize: `${opts.fontSize ?? 15}px`,
      fontStyle: '600',
      color: palette.textColor,
      resolution: getRenderDpr(),
    })
    .setOrigin(0.5);

  hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
    drawState(palette.hoverFill);
  });
  hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
    drawState(palette.baseFill);
    container.setScale(1);
  });
  hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
    container.setScale(0.98);
    scene.time.delayedCall(90, () => {
      if (container.active) {
        container.setScale(1);
      }
    });
    opts.onClick();
  });

  container.add([surface, hitZone, label]);
  return container;
}

/**
 * Draws the bronze/gold signature divider rule with a small carved diamond center crest.
 */
export function drawBronzeDivider(
  scene: Phaser.Scene,
  x: number,
  y: number,
  halfWidth: number,
  alpha = 0.55,
): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics();
  const diamond = 4;
  g.lineStyle(1, UI_THEME.bronze, alpha);
  g.lineBetween(x - halfWidth, y, x - diamond - 6, y);
  g.lineBetween(x + diamond + 6, y, x + halfWidth, y);
  g.fillStyle(UI_THEME.gold, Math.min(1, alpha + 0.25));
  g.fillPoints(
    [
      { x, y: y - diamond },
      { x: x + diamond, y },
      { x, y: y + diamond },
      { x: x - diamond, y },
    ],
    true,
  );
  return g;
}

/**
 * Draws a crisp 16px vector speaker icon (no emojis) inside a small square button.
 */
export function createSpeakerToggle(
  scene: Phaser.Scene,
  x: number,
  y: number,
  size: number,
  isMuted: boolean,
  onToggle: () => void,
): Phaser.GameObjects.Container {
  const container = scene.add.container(x, y);
  const bg = scene.add.graphics();
  const icon = scene.add.graphics();
  const strokeColor = isMuted ? UI_THEME.textMutedNum : UI_THEME.textSecondaryNum;

  const paintBg = (fill: number) => {
    drawCraftedSurface(bg, 0, 0, size, size, {
      fillColor: fill,
      strokeColor: UI_THEME.textPrimaryNum,
      strokeAlpha: 0.1,
      radius: 8,
      topHighlightAlpha: 0.06,
    });
  };
  paintBg(UI_THEME.cardBg);

  // Speaker cone + waves or mute slash (1.5px clean line work)
  icon.fillStyle(strokeColor, 1);
  icon.fillPoints(
    [
      { x: -6, y: -2 },
      { x: -3, y: -2 },
      { x: 1, y: -5 },
      { x: 1, y: 5 },
      { x: -3, y: 2 },
      { x: -6, y: 2 },
    ],
    true,
  );
  icon.lineStyle(1.5, strokeColor, 1);
  if (isMuted) {
    icon.lineBetween(3, -3, 7, 3);
    icon.lineBetween(7, -3, 3, 3);
  } else {
    icon.beginPath();
    icon.arc(1, 0, 4, -0.75, 0.75, false);
    icon.strokePath();
    icon.beginPath();
    icon.arc(1, 0, 7, -0.65, 0.65, false);
    icon.strokePath();
  }

  const hitZone = scene.add
    .zone(0, 0, size, size)
    .setInteractive({ useHandCursor: true });
  hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => paintBg(UI_THEME.raisedBg));
  hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => paintBg(UI_THEME.cardBg));
  hitZone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, onToggle);

  container.add([bg, icon, hitZone]);
  return container;
}

export interface StaggerableUiElement {
  y: number;
  scaleX?: number;
  scaleY?: number;
  setAlpha(value?: number): unknown;
  setScale?(x: number, y?: number): unknown;
}

/**
 * Applies a subtle scale-pop entrance without ever hiding elements at alpha 0,
 * so interrupted tweens on interactive modals never leave buttons or cards invisible.
 */
export function animateStaggeredEntrance(
  scene: Phaser.Scene,
  targets: readonly StaggerableUiElement[],
  baseDelayMs = 0,
  staggerMs = 45,
  _risePx = 0,
  durationMs = 180,
  scaleFrom = 0.96,
): void {
  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    target.setAlpha(1);
    if (!target.setScale || scaleFrom >= 1) {
      continue;
    }

    const restScaleX = target.scaleX ?? 1;
    const restScaleY = target.scaleY ?? 1;
    target.setScale(restScaleX * scaleFrom, restScaleY * scaleFrom);
    scene.tweens.add({
      targets: target,
      scaleX: restScaleX,
      scaleY: restScaleY,
      duration: durationMs,
      delay: baseDelayMs + i * staggerMs,
      ease: UI_EASE,
    });
  }
}
