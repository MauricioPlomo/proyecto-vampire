import type { JoystickOutput, Vec2 } from './types';

const EPSILON = 1e-6;

/** Clamps a numeric value to the inclusive range [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Linearly interpolates between two RGB 0xRRGGBB colors. */
export function lerpRgbColor(fromColor: number, toColor: number, t: number): number {
  const ratio = clamp(t, 0, 1);
  const r1 = (fromColor >> 16) & 0xff;
  const g1 = (fromColor >> 8) & 0xff;
  const b1 = fromColor & 0xff;

  const r2 = (toColor >> 16) & 0xff;
  const g2 = (toColor >> 8) & 0xff;
  const b2 = toColor & 0xff;

  const r = Math.round(r1 + (r2 - r1) * ratio);
  const g = Math.round(g1 + (g2 - g1) * ratio);
  const b = Math.round(b1 + (b2 - b1) * ratio);

  return (r << 16) | (g << 8) | b;
}

/** Computes Euclidean length of a 2D vector. */
export function vecLength(x: number, y: number): number {
  return Math.hypot(x, y);
}

/** Computes squared Euclidean distance between two points (avoids Math.sqrt). */
export function distanceSquared(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

/** Checks whether two circles overlap using squared distance (avoids Math.sqrt). */
export function circlesOverlap(
  ax: number,
  ay: number,
  ar: number,
  bx: number,
  by: number,
  br: number,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const radiusSum = ar + br;
  return dx * dx + dy * dy <= radiusSum * radiusSum;
}

/** Fast 2D distance approximation without Math.sqrt (~4% max error). */
export function approxOctagonalDistance(dx: number, dy: number): number {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  return ax > ay ? ax + 0.414 * ay : ay + 0.414 * ax;
}

/** Normalizes a 2D vector, returning (0, 0) when magnitude is negligible. */
export function normalizeVector(x: number, y: number): Vec2 {
  const length = Math.hypot(x, y);
  if (length <= EPSILON) {
    return { x: 0, y: 0 };
  }
  return { x: x / length, y: y / length };
}

/**
 * Converts a 60 Hz reference lerp factor into a frame-rate independent factor
 * for the given elapsed frame time in seconds.
 */
export function frameRateIndependentLerp(baseLerp60Hz: number, dtSeconds: number): number {
  const clampedBase = clamp(baseLerp60Hz, 0, 1);
  if (clampedBase === 0 || clampedBase === 1) {
    return clampedBase;
  }
  return clamp(1 - Math.pow(1 - clampedBase, dtSeconds * 60), 0, 1);
}

/**
 * Combines digital keyboard input and analog virtual joystick input into a single
 * movement vector whose magnitude never exceeds 1.
 */
export function combineMovementInputs(keyboard: Vec2, joystick: Vec2): Vec2 {
  const x = keyboard.x + joystick.x;
  const y = keyboard.y + joystick.y;
  const length = Math.hypot(x, y);
  if (length <= EPSILON) {
    return { x: 0, y: 0 };
  }
  if (length > 1) {
    return { x: x / length, y: y / length };
  }
  return { x, y };
}

/**
 * Evaluates a dynamic virtual joystick from anchor origin and current pointer position,
 * clamping knob travel to maxDistance and rescaling magnitude outside the deadZone.
 */
export function computeJoystickOutput(
  originX: number,
  originY: number,
  currentX: number,
  currentY: number,
  maxDistance: number,
  deadZone: number,
): JoystickOutput {
  const dx = currentX - originX;
  const dy = currentY - originY;
  const distance = Math.hypot(dx, dy);

  if (distance <= EPSILON || maxDistance <= EPSILON) {
    return {
      vector: { x: 0, y: 0 },
      knobX: originX,
      knobY: originY,
      strength: 0,
    };
  }

  const nx = dx / distance;
  const ny = dy / distance;
  const clampedDistance = Math.min(distance, maxDistance);
  const knobX = originX + nx * clampedDistance;
  const knobY = originY + ny * clampedDistance;

  const rawRatio = clampedDistance / maxDistance;
  const safeDeadZone = clamp(deadZone, 0, 0.99);
  if (rawRatio <= safeDeadZone) {
    return {
      vector: { x: 0, y: 0 },
      knobX,
      knobY,
      strength: 0,
    };
  }

  const strength = clamp((rawRatio - safeDeadZone) / (1 - safeDeadZone), 0, 1);
  return {
    vector: { x: nx * strength, y: ny * strength },
    knobX,
    knobY,
    strength,
  };
}

/** Integrates a 2D position using custom Euler movement math. */
export function stepPosition(
  x: number,
  y: number,
  dirX: number,
  dirY: number,
  speed: number,
  dtSeconds: number,
): Vec2 {
  return {
    x: x + dirX * speed * dtSeconds,
    y: y + dirY * speed * dtSeconds,
  };
}

/**
 * Resolves the camera zoom for the current CSS viewport so the visible world
 * keeps the design size (a 1920x1080 window magnifies 1.5x instead of showing
 * 1920 world pixels), clamped for tiny and very large screens.
 */
export function resolveViewportZoomScale(
  cssWidth: number,
  cssHeight: number,
  designWidth: number,
  designHeight: number,
  minScale: number,
  maxScale: number,
): number {
  const widthScale = cssWidth / Math.max(1, designWidth);
  const heightScale = cssHeight / Math.max(1, designHeight);
  return clamp(Math.min(widthScale, heightScale), minScale, maxScale);
}

/** Shortest signed angular difference in radians, used to tilt toward movement. */
export function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % WALK_TAU;
  if (delta > Math.PI) {
    delta -= WALK_TAU;
  } else if (delta < -Math.PI) {
    delta += WALK_TAU;
  }
  return delta;
}

export interface WalkPose {
  phase: number;
  bobY: number;
  scaleX: number;
  scaleY: number;
  /** Subtle forward/backward lean in radians; never a full spin. */
  lean: number;
}

const WALK_TAU = Math.PI * 2;

/**
 * Advances a procedural walk cycle from the distance covered this frame.
 * Sprites are drawn front-facing, so the stride reads as a vertical hop plus
 * squash/stretch instead of a rotation.
 */
export function computeWalkPose(
  phase: number,
  movedDistance: number,
  stridePx: number,
  bodySize: number,
  moving: boolean,
): WalkPose {
  if (!moving || movedDistance <= 0 || stridePx <= 0) {
    return { phase, bobY: 0, scaleX: 1, scaleY: 1, lean: 0 };
  }

  const nextPhase = (phase + (movedDistance / stridePx) * WALK_TAU) % WALK_TAU;
  const wave = Math.abs(Math.sin(nextPhase));
  const swing = Math.sin(nextPhase);

  return {
    phase: nextPhase,
    bobY: -wave * bodySize * 0.085,
    scaleX: 1 - wave * 0.05,
    scaleY: 1 + wave * 0.08,
    lean: swing * 0.075,
  };
}

/**
 * Idle breathing pose advanced by wall-clock time. Keeps standing characters
 * alive without any sprite sheet: a slow vertical swell plus a tiny bob.
 */
export function computeIdlePose(
  timeMs: number,
  bodySize: number,
): Pick<WalkPose, 'bobY' | 'scaleX' | 'scaleY'> {
  const t = (timeMs % 2600) / 2600;
  const breath = Math.sin(t * WALK_TAU);
  return {
    bobY: -Math.max(0, breath) * bodySize * 0.012,
    scaleX: 1 - breath * 0.012,
    scaleY: 1 + breath * 0.016,
  };
}

/**
 * Computes squared despawn radius from viewport dimensions and multiplier
 * without calling Math.sqrt.
 */
export function computeDespawnRadiusSq(
  viewWidth: number,
  viewHeight: number,
  multiplier: number,
): number {
  const halfW = viewWidth * 0.5;
  const halfH = viewHeight * 0.5;
  const halfDiagSq = halfW * halfW + halfH * halfH;
  return halfDiagSq * multiplier * multiplier;
}
