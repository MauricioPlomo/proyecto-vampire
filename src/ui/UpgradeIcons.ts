import Phaser from 'phaser';
import type {
  ArcanaEffectId,
  CharacterClassEmblem,
  MetaUpgradeStatType,
} from '../core/types';
import { UI_THEME } from './theme';

interface Point2D {
  x: number;
  y: number;
}

/** Stats that get a vector emblem on the level-up cards (weapons use their sprite). */
/** Spectacle weapons with a dedicated vector crest on their unlock card. */
export type WeaponEmblemId =
  | 'flint_spear'
  | 'arrow_rain'
  | 'micro_missiles'
  | 'orbit_stone';

export type UpgradeStatIcon =
  | 'damage'
  | 'fireRate'
  | 'moveSpeed'
  | 'magnetRadius'
  | 'maxHp'
  | 'heal'
  | 'coins'
  | 'pierce'
  | 'projectiles'
  | 'orbitStones'
  | 'range'
  | 'ultimate';

/**
 * Draws the level-up card medallion: the same forged octagon frame as the shop
 * medallions around a crisp vector emblem for the card's stat (zero emojis).
 */
export function createUpgradeMedallion(
  scene: Phaser.Scene,
  x: number,
  y: number,
  size: number,
  stat: UpgradeStatIcon,
  accentColor: number,
): Phaser.GameObjects.Graphics {
  const gfx = scene.add.graphics({ x, y });
  const r = size * 0.5;

  drawOctagonFrame(gfx, r, accentColor);

  const emblemScale = r * 0.62;
  switch (stat) {
    case 'damage':
      drawEdgeBladeEmblem(gfx, emblemScale);
      break;
    case 'fireRate':
      drawCadenceBoltEmblem(gfx, emblemScale);
      break;
    case 'moveSpeed':
      drawWingedBootEmblem(gfx, emblemScale);
      break;
    case 'magnetRadius':
      drawHorseshoeMagnetEmblem(gfx, emblemScale);
      break;
    case 'maxHp':
      drawVitalityHeartEmblem(gfx, emblemScale);
      break;
    case 'heal':
      drawHealingFlaskEmblem(gfx, emblemScale);
      break;
    case 'coins':
      drawCoinStackEmblem(gfx, emblemScale);
      break;
    case 'pierce':
      drawPiercingArrowEmblem(gfx, emblemScale);
      break;
    case 'projectiles':
      drawProjectileFanEmblem(gfx, emblemScale);
      break;
    case 'orbitStones':
      drawOrbitStoneEmblem(gfx, emblemScale);
      break;
    case 'range':
      drawReticleEmblem(gfx, emblemScale);
      break;
    case 'ultimate':
      drawUltimateCoreEmblem(gfx, emblemScale);
      break;
  }

  return gfx;
}

/**
 * Class medallion for the hero cards: same forged octagon as the rest of the
 * UI, with one distinct vector crest per archetype (no emojis).
 */
export function createWeaponMedallion(
  scene: Phaser.Scene,
  x: number,
  y: number,
  size: number,
  weapon: WeaponEmblemId,
  accentColor: number,
): Phaser.GameObjects.Graphics {
  const gfx = scene.add.graphics({ x, y });
  const r = size * 0.5;

  drawOctagonFrame(gfx, r, accentColor);

  const emblemScale = r * 0.58;
  switch (weapon) {
    case 'flint_spear':
      drawFlintSpearEmblem(gfx, emblemScale);
      break;
    case 'arrow_rain':
      drawArrowRainEmblem(gfx, emblemScale);
      break;
    case 'micro_missiles':
      drawMicroMissileEmblem(gfx, emblemScale);
      break;
    case 'orbit_stone':
      drawOrbitStoneEmblem(gfx, emblemScale);
      break;
  }

  return gfx;
}

export function createClassEmblem(
  scene: Phaser.Scene,
  x: number,
  y: number,
  size: number,
  emblem: CharacterClassEmblem,
  accentColor: number,
): Phaser.GameObjects.Graphics {
  const gfx = scene.add.graphics({ x, y });
  const r = size * 0.5;

  drawOctagonFrame(gfx, r, accentColor);

  const emblemScale = r * 0.56;
  switch (emblem) {
    case 'chrono':
      drawChronoEmblem(gfx, emblemScale);
      break;
    case 'berserker':
      drawBerserkerEmblem(gfx, emblemScale);
      break;
    case 'techno':
      drawTechnoEmblem(gfx, emblemScale);
      break;
  }

  return gfx;
}

/**
 * Draws a forged octagonal medallion containing a dedicated crisp vector emblem
 * for a permanent meta-upgrade card (zero emojis, pure Phaser Graphics).
 */
export function createMetaUpgradeMedallion(
  scene: Phaser.Scene,
  x: number,
  y: number,
  size: number,
  stat: MetaUpgradeStatType,
  accentColor: number,
): Phaser.GameObjects.Graphics {
  const gfx = scene.add.graphics({ x, y });
  const r = size * 0.5;

  drawOctagonFrame(gfx, r, accentColor);

  const emblemScale = r * 0.62;
  switch (stat) {
    case 'maxHp':
      drawVitalityHeartEmblem(gfx, emblemScale);
      break;
    case 'damage':
      drawEdgeBladeEmblem(gfx, emblemScale);
      break;
    case 'moveSpeed':
      drawWingedBootEmblem(gfx, emblemScale);
      break;
    case 'magnetRadius':
      drawHorseshoeMagnetEmblem(gfx, emblemScale);
      break;
    case 'coinGain':
      drawCoinStackEmblem(gfx, emblemScale);
      break;
    case 'rerolls':
    case 'skips':
    case 'banishes':
      drawFateWheelEmblem(gfx, emblemScale);
      break;
  }

  return gfx;
}

/** Twin chasing arrows for the level-up actions (reroll, skip, banish). */
function drawFateWheelEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const radius = s * 0.62;
  const thickness = Math.max(2, s * 0.2);

  gfx.lineStyle(thickness, 0xdba646, 1);
  gfx.beginPath();
  gfx.arc(0, 0, radius, Math.PI * 0.18, Math.PI * 1.05);
  gfx.strokePath();
  gfx.lineStyle(thickness, 0x8ff5ea, 1);
  gfx.beginPath();
  gfx.arc(0, 0, radius, Math.PI * 1.18, Math.PI * 2.05);
  gfx.strokePath();

  // Arrowheads closing each arc counter-clockwise.
  gfx.fillStyle(0xdba646, 1);
  gfx.fillTriangle(
    -radius * 0.98,
    -radius * 0.2,
    -radius * 0.42,
    -radius * 0.34,
    -radius * 0.66,
    radius * 0.16,
  );
  gfx.fillStyle(0x8ff5ea, 1);
  gfx.fillTriangle(
    radius * 0.98,
    radius * 0.2,
    radius * 0.42,
    radius * 0.34,
    radius * 0.66,
    -radius * 0.16,
  );

  gfx.fillStyle(0xf2ece1, 0.9);
  gfx.fillCircle(0, 0, Math.max(2, s * 0.16));
}

function buildOctagonPoints(radius: number): Point2D[] {
  const points: Point2D[] = [];
  const step = (Math.PI * 2) / 8;
  const offset = Math.PI / 8;
  for (let i = 0; i < 8; i += 1) {
    const angle = offset + step * i;
    points.push({
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });
  }
  return points;
}

function drawOctagonFrame(
  gfx: Phaser.GameObjects.Graphics,
  radius: number,
  accentColor: number,
): void {
  const outer = buildOctagonPoints(radius);
  gfx.fillStyle(UI_THEME.voidBg, 1);
  gfx.fillPoints(outer, true);
  gfx.lineStyle(1.5, accentColor, 0.85);
  gfx.strokePoints(outer, true);

  const inner = buildOctagonPoints(radius - Math.max(2.5, radius * 0.16));
  gfx.fillStyle(accentColor, 0.11);
  gfx.fillPoints(inner, true);
  gfx.lineStyle(1, UI_THEME.bronzeMuted, 0.45);
  gfx.strokePoints(inner, true);
}

function drawVitalityHeartEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const pts: Point2D[] = [];
  const steps = 28;
  const scaleX = s / 16.5;
  const scaleY = s / 15.5;
  for (let i = 0; i < steps; i += 1) {
    const t = (Math.PI * 2 * i) / steps;
    const sinT = Math.sin(t);
    const px = 16 * sinT * sinT * sinT;
    const py = -(
      13 * Math.cos(t) -
      5 * Math.cos(2 * t) -
      2 * Math.cos(3 * t) -
      Math.cos(4 * t)
    );
    pts.push({ x: px * scaleX, y: py * scaleY + s * 0.08 });
  }

  gfx.fillStyle(0x9e2f2f, 1);
  gfx.fillPoints(pts, true);

  // Subtle carved top-left anatomical sheen on upper heart chamber
  gfx.fillStyle(0xd96b52, 0.65);
  gfx.fillEllipse(-s * 0.34, -s * 0.24, s * 0.42, s * 0.28);

  gfx.lineStyle(1.3, 0xf2ece1, 0.88);
  gfx.strokePoints(pts, true);

  // Integrated bright green + cross centered cleanly inside the heart
  const armLen = Math.max(4, s * 0.84);
  const armThick = Math.max(2, s * 0.28);
  gfx.fillStyle(UI_THEME.voidBg, 0.92);
  gfx.fillRect(-armThick * 0.5 - 1, -armLen * 0.5 - 1, armThick + 2, armLen + 2);
  gfx.fillRect(-armLen * 0.5 - 1, -armThick * 0.5 - 1, armLen + 2, armThick + 2);

  gfx.fillStyle(UI_THEME.positive, 1);
  gfx.fillRect(-armThick * 0.5, -armLen * 0.5, armThick, armLen);
  gfx.fillRect(-armLen * 0.5, -armThick * 0.5, armLen, armThick);

  gfx.fillStyle(0xb9f6ca, 0.9);
  gfx.fillRect(-armThick * 0.25, -armLen * 0.36, armThick * 0.5, armLen * 0.72);
}

function drawEdgeBladeEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  // Diagonal longsword pointing toward upper-right with dual-facet steel bevel
  const upperEdge: Point2D[] = [
    { x: -s * 0.38, y: s * 0.16 },
    { x: -s * 0.16, y: s * 0.38 },
    { x: s * 0.82, y: -s * 0.82 },
    { x: s * 0.48, y: -s * 0.72 },
  ];
  gfx.fillStyle(0xf2ece1, 1);
  gfx.fillPoints(upperEdge, true);

  const lowerEdge: Point2D[] = [
    { x: -s * 0.16, y: s * 0.38 },
    { x: s * 0.82, y: -s * 0.82 },
    { x: s * 0.72, y: -s * 0.48 },
    { x: -s * 0.16, y: s * 0.38 },
  ];
  gfx.fillStyle(0x9a9387, 1);
  gfx.fillPoints(lowerEdge, true);

  gfx.lineStyle(1, UI_THEME.voidBg, 0.7);
  gfx.lineBetween(-s * 0.27, s * 0.27, s * 0.78, -s * 0.78);

  // Forged bronze crossguard and pommel
  const guard: Point2D[] = [
    { x: -s * 0.62, y: -s * 0.02 },
    { x: -s * 0.48, y: -s * 0.14 },
    { x: s * 0.14, y: s * 0.48 },
    { x: s * 0.02, y: s * 0.62 },
  ];
  gfx.fillStyle(UI_THEME.gold, 1);
  gfx.fillPoints(guard, true);
  gfx.lineStyle(1, UI_THEME.voidBg, 0.8);
  gfx.strokePoints(guard, true);

  gfx.lineStyle(Math.max(2, s * 0.2), 0x8f6a29, 1);
  gfx.lineBetween(-s * 0.3, s * 0.3, -s * 0.72, s * 0.72);
  gfx.fillStyle(UI_THEME.gold, 1);
  gfx.fillCircle(-s * 0.76, s * 0.76, Math.max(2, s * 0.18));

  // Crimson impact glint near the tip
  const gx = s * 0.68;
  const gy = -s * 0.68;
  const rOut = s * 0.36;
  const rIn = s * 0.1;
  const star: Point2D[] = [
    { x: gx, y: gy - rOut },
    { x: gx + rIn, y: gy - rIn },
    { x: gx + rOut, y: gy },
    { x: gx + rIn, y: gy + rIn },
    { x: gx, y: gy + rOut },
    { x: gx - rIn, y: gy + rIn },
    { x: gx - rOut, y: gy },
    { x: gx - rIn, y: gy - rIn },
  ];
  gfx.fillStyle(0xd96b52, 0.95);
  gfx.fillPoints(star, true);
  gfx.fillStyle(0xfee2e2, 1);
  gfx.fillCircle(gx, gy, Math.max(1.5, s * 0.11));
}

function drawWingedBootEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  // Motion lines beneath sole
  gfx.lineStyle(1.3, 0x68a3ba, 0.8);
  gfx.lineBetween(-s * 0.9, s * 0.68, -s * 0.1, s * 0.68);
  gfx.lineBetween(-s * 0.72, s * 0.88, s * 0.32, s * 0.88);

  // Swept wing feathers rising off the ankle
  const upperWing: Point2D[] = [
    { x: -s * 0.08, y: -s * 0.12 },
    { x: -s * 0.88, y: -s * 0.68 },
    { x: -s * 0.66, y: -s * 0.22 },
    { x: -s * 0.84, y: -s * 0.1 },
    { x: -s * 0.42, y: s * 0.08 },
    { x: -s * 0.1, y: s * 0.18 },
  ];
  gfx.fillStyle(0x68a3ba, 1);
  gfx.fillPoints(upperWing, true);
  gfx.lineStyle(1, 0xd8eef5, 0.9);
  gfx.strokePoints(upperWing, true);

  // Stylized greave/boot profile leaning forward
  const boot: Point2D[] = [
    { x: -s * 0.14, y: -s * 0.72 },
    { x: s * 0.28, y: -s * 0.72 },
    { x: s * 0.24, y: s * 0.12 },
    { x: s * 0.88, y: s * 0.26 },
    { x: s * 0.86, y: s * 0.52 },
    { x: -s * 0.24, y: s * 0.52 },
    { x: -s * 0.26, y: s * 0.16 },
  ];
  gfx.fillStyle(UI_THEME.bronze, 1);
  gfx.fillPoints(boot, true);
  gfx.lineStyle(1.2, 0xf2ece1, 0.85);
  gfx.strokePoints(boot, true);

  // Bronze cuff trim
  gfx.fillStyle(UI_THEME.gold, 1);
  gfx.fillRect(-s * 0.18, -s * 0.72, s * 0.5, s * 0.16);
}

function drawHorseshoeMagnetEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  // Classic upright U-magnet rotated -22 deg for dynamic clarity
  const rot = -0.35;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rotatePt = (px: number, py: number): Point2D => ({
    x: px * cosR - py * sinR,
    y: px * sinR + py * cosR + s * 0.06,
  });

  const outerR = s * 0.74;
  const innerR = s * 0.38;
  const legTopY = -s * 0.54;
  const arcCenterY = s * 0.08;

  // Build full thick U-body polygon (curved base + side shanks)
  const segments = 16;
  const bodyPts: Point2D[] = [rotatePt(-outerR, legTopY)];
  for (let i = 0; i <= segments; i += 1) {
    const angle = Math.PI - (Math.PI * i) / segments;
    bodyPts.push(rotatePt(Math.cos(angle) * outerR, arcCenterY + Math.sin(angle) * outerR));
  }
  bodyPts.push(rotatePt(outerR, legTopY));
  bodyPts.push(rotatePt(innerR, legTopY));
  for (let i = segments; i >= 0; i -= 1) {
    const angle = Math.PI - (Math.PI * i) / segments;
    bodyPts.push(rotatePt(Math.cos(angle) * innerR, arcCenterY + Math.sin(angle) * innerR));
  }
  bodyPts.push(rotatePt(-innerR, legTopY));

  gfx.fillStyle(0x7d8590, 1);
  gfx.fillPoints(bodyPts, true);
  gfx.lineStyle(1.1, 0xf2ece1, 0.82);
  gfx.strokePoints(bodyPts, true);

  // Left pole cap (North - warm vermilion)
  const tipBottomY = -s * 0.2;
  const leftTip = [
    rotatePt(-outerR, legTopY),
    rotatePt(-innerR, legTopY),
    rotatePt(-innerR, tipBottomY),
    rotatePt(-outerR, tipBottomY),
  ];
  gfx.fillStyle(0xd96b52, 1);
  gfx.fillPoints(leftTip, true);
  gfx.lineStyle(1, 0xfee2e2, 0.85);
  gfx.strokePoints(leftTip, true);

  // Right pole cap (South - crisp verdigris)
  const rightTip = [
    rotatePt(innerR, legTopY),
    rotatePt(outerR, legTopY),
    rotatePt(outerR, tipBottomY),
    rotatePt(innerR, tipBottomY),
  ];
  gfx.fillStyle(UI_THEME.verdigris, 1);
  gfx.fillPoints(rightTip, true);
  gfx.lineStyle(1, 0xccfbf1, 0.85);
  gfx.strokePoints(rightTip, true);

  // Subtle magnetic field chevron above poles
  const f1 = rotatePt(-s * 0.16, -s * 0.78);
  const f2 = rotatePt(0, -s * 0.94);
  const f3 = rotatePt(s * 0.16, -s * 0.78);
  gfx.lineStyle(1.4, 0x99f6e4, 0.9);
  gfx.lineBetween(f1.x, f1.y, f2.x, f2.y);
  gfx.lineBetween(f2.x, f2.y, f3.x, f3.y);
}

function drawCadenceBoltEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  // Lightning bolt flanked by tempo marks: "fires faster".
  const bolt: Point2D[] = [
    { x: s * 0.14, y: -s * 0.94 },
    { x: -s * 0.54, y: s * 0.1 },
    { x: -s * 0.04, y: s * 0.06 },
    { x: -s * 0.22, y: s * 0.94 },
    { x: s * 0.54, y: -s * 0.12 },
    { x: s * 0.06, y: -s * 0.06 },
  ];
  gfx.fillStyle(0xf1c453, 1);
  gfx.fillPoints(bolt, true);
  gfx.lineStyle(1.2, 0xfff7e0, 0.92);
  gfx.strokePoints(bolt, true);

  gfx.lineStyle(1.3, 0x8fb3c7, 0.85);
  gfx.beginPath();
  gfx.arc(0, 0, s * 1.02, -0.9, -0.2);
  gfx.strokePath();
  gfx.beginPath();
  gfx.arc(0, 0, s * 1.02, 2.2, 2.9);
  gfx.strokePath();
}

function drawHealingFlaskEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const body: Point2D[] = [
    { x: -s * 0.2, y: -s * 0.9 },
    { x: s * 0.2, y: -s * 0.9 },
    { x: s * 0.2, y: -s * 0.42 },
    { x: s * 0.64, y: s * 0.26 },
    { x: s * 0.5, y: s * 0.86 },
    { x: -s * 0.5, y: s * 0.86 },
    { x: -s * 0.64, y: s * 0.26 },
    { x: -s * 0.2, y: -s * 0.42 },
  ];
  gfx.fillStyle(0x1b2f2a, 1);
  gfx.fillPoints(body, true);
  gfx.lineStyle(1.4, 0xa7d8c3, 0.9);
  gfx.strokePoints(body, true);

  const liquid: Point2D[] = [
    { x: -s * 0.56, y: s * 0.3 },
    { x: s * 0.56, y: s * 0.3 },
    { x: s * 0.44, y: s * 0.78 },
    { x: -s * 0.44, y: s * 0.78 },
  ];
  gfx.fillStyle(UI_THEME.positive, 0.92);
  gfx.fillPoints(liquid, true);
  gfx.fillStyle(0xb9f6ca, 0.55);
  gfx.fillEllipse(-s * 0.16, s * 0.42, s * 0.34, s * 0.12);

  gfx.fillStyle(UI_THEME.bronze, 1);
  gfx.fillRoundedRect(-s * 0.26, -s * 1.02, s * 0.52, s * 0.24, Math.max(2, s * 0.08));

  const arm = s * 0.46;
  const thick = Math.max(2, s * 0.16);
  const crossY = s * 0.54;
  gfx.fillStyle(0xf2ece1, 0.96);
  gfx.fillRect(-thick / 2, crossY - arm / 2, thick, arm);
  gfx.fillRect(-arm / 2, crossY - thick / 2, arm, thick);
}

function drawPiercingArrowEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const plate: Point2D[] = [
    { x: -s * 0.92, y: -s * 0.72 },
    { x: -s * 0.18, y: -s * 0.54 },
    { x: -s * 0.18, y: s * 0.54 },
    { x: -s * 0.92, y: s * 0.72 },
  ];
  gfx.fillStyle(0x544c41, 1);
  gfx.fillPoints(plate, true);
  gfx.lineStyle(1.1, 0xb8ae9c, 0.85);
  gfx.strokePoints(plate, true);

  gfx.lineStyle(Math.max(2, s * 0.16), 0xe8dfd0, 1);
  gfx.lineBetween(-s * 0.7, s * 0.62, s * 0.62, -s * 0.56);

  const head: Point2D[] = [
    { x: s * 0.96, y: -s * 0.92 },
    { x: s * 0.4, y: -s * 0.72 },
    { x: s * 0.62, y: -s * 0.34 },
  ];
  gfx.fillStyle(UI_THEME.gold, 1);
  gfx.fillPoints(head, true);
  gfx.lineStyle(1, 0xfff3c4, 0.9);
  gfx.strokePoints(head, true);

  gfx.fillStyle(0xd96b52, 1);
  gfx.fillTriangle(-s * 0.7, s * 0.62, -s * 0.98, s * 0.22, -s * 0.56, s * 0.48);
}

function drawProjectileFanEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const bolt: Point2D[] = [
    { x: -s * 0.46, y: -s * 0.12 },
    { x: s * 0.26, y: -s * 0.12 },
    { x: s * 0.26, y: -s * 0.32 },
    { x: s * 0.9, y: 0 },
    { x: s * 0.26, y: s * 0.32 },
    { x: s * 0.26, y: s * 0.12 },
    { x: -s * 0.46, y: s * 0.12 },
  ];
  const angles = [-0.5, 0, 0.5];
  for (let i = 0; i < angles.length; i += 1) {
    const cosA = Math.cos(angles[i]);
    const sinA = Math.sin(angles[i]);
    const rotated = bolt.map((p) => ({
      x: p.x * cosA - p.y * sinA - s * 0.12,
      y: p.x * sinA + p.y * cosA,
    }));
    gfx.fillStyle(i === 1 ? UI_THEME.gold : 0xb8ae9c, 1);
    gfx.fillPoints(rotated, true);
    gfx.lineStyle(1, UI_THEME.voidBg, 0.75);
    gfx.strokePoints(rotated, true);
  }
}

function drawCoinStackEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const coinW = s * 1.18;
  const coinH = s * 0.44;
  const stepY = s * 0.34;

  const stackOffsets = [
    { dx: -s * 0.08, dy: s * 0.42 },
    { dx: s * 0.06, dy: s * 0.42 - stepY },
    { dx: -s * 0.04, dy: s * 0.42 - stepY * 2 },
  ];

  for (let i = 0; i < stackOffsets.length; i += 1) {
    const { dx, dy } = stackOffsets[i];
    // Coin cylindrical rim shadow
    gfx.fillStyle(0x7c5b22, 1);
    gfx.fillEllipse(dx, dy + s * 0.14, coinW, coinH);
    // Hammered gold upper face
    gfx.fillStyle(i === stackOffsets.length - 1 ? 0xebba57 : UI_THEME.gold, 1);
    gfx.fillEllipse(dx, dy, coinW, coinH);
    gfx.lineStyle(1.1, 0xfff3c4, 0.85);
    gfx.strokeEllipse(dx, dy, coinW, coinH);
  }

  // Inner stamp ring and specular star glint on the topmost coin
  const top = stackOffsets[stackOffsets.length - 1];
  gfx.lineStyle(1, 0x8f6a29, 0.75);
  gfx.strokeEllipse(top.dx, top.dy, coinW * 0.62, coinH * 0.56);

  const gx = top.dx + coinW * 0.34;
  const gy = top.dy - coinH * 0.34;
  const rOut = s * 0.28;
  const rIn = s * 0.08;
  const glint: Point2D[] = [
    { x: gx, y: gy - rOut },
    { x: gx + rIn, y: gy - rIn },
    { x: gx + rOut, y: gy },
    { x: gx + rIn, y: gy + rIn },
    { x: gx, y: gy + rOut },
    { x: gx - rIn, y: gy + rIn },
    { x: gx - rOut, y: gy },
    { x: gx - rIn, y: gy - rIn },
  ];
  gfx.fillStyle(0xfffbeb, 1);
  gfx.fillPoints(glint, true);
}

/**
 * Draws the violet medallion used by the six Chronological Pacts: the same
 * forged octagon frame as the upgrade cards, tuned to the arcane palette, with
 * a dedicated vector emblem per Pact (zero emojis, pure Phaser Graphics).
 */
export function createArcanaMedallion(
  scene: Phaser.Scene,
  x: number,
  y: number,
  size: number,
  effect: ArcanaEffectId,
  accentColor: number,
): Phaser.GameObjects.Graphics {
  const gfx = scene.add.graphics({ x, y });
  const r = size * 0.5;

  drawOctagonFrame(gfx, r, accentColor);
  gfx.lineStyle(1, 0x7c3aed, 0.5);
  gfx.strokeCircle(0, 0, r * 0.74);

  const emblemScale = r * 0.58;
  switch (effect) {
    case 'seismic_bounce':
      drawSeismicBounceEmblem(gfx, emblemScale);
      break;
    case 'vital_overload':
      drawVitalOverloadEmblem(gfx, emblemScale);
      break;
    case 'crystal_pact':
      drawCrystalPactEmblem(gfx, emblemScale);
      break;
    case 'temporal_echo':
      drawTemporalEchoEmblem(gfx, emblemScale);
      break;
    case 'gravitational_magnet':
      drawGravitationalMagnetEmblem(gfx, emblemScale);
      break;
    case 'war_alchemy':
      drawWarAlchemyEmblem(gfx, emblemScale);
      break;
  }

  return gfx;
}

/** Rebote Sísmico: a stone striking a wall with two rebound arrows. */
function drawSeismicBounceEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const stone: Point2D[] = [
    { x: -s * 0.88, y: s * 0.1 },
    { x: -s * 0.52, y: -s * 0.42 },
    { x: -s * 0.1, y: -s * 0.52 },
    { x: -s * 0.02, y: s * 0.02 },
    { x: -s * 0.34, y: s * 0.52 },
    { x: -s * 0.8, y: s * 0.44 },
  ];
  gfx.fillStyle(0xcbd5e1, 1);
  gfx.fillPoints(stone, true);
  gfx.lineStyle(1.1, 0xf8fafc, 0.85);
  gfx.strokePoints(stone, true);
  gfx.lineStyle(1, 0x64748b, 0.8);
  gfx.lineBetween(-s * 0.6, -s * 0.18, -s * 0.24, s * 0.3);

  // Wall plate
  gfx.fillStyle(0x4c1d95, 1);
  gfx.fillRoundedRect(s * 0.16, -s * 0.86, s * 0.24, s * 1.72, 2);
  gfx.lineStyle(1, 0xc4b5fd, 0.9);
  gfx.strokeRoundedRect(s * 0.16, -s * 0.86, s * 0.24, s * 1.72, 2);

  // Two rebound arrows leaving the wall
  gfx.lineStyle(Math.max(1.4, s * 0.16), 0xa855f7, 1);
  gfx.beginPath();
  gfx.arc(s * 0.62, -s * 0.34, s * 0.5, Math.PI * 0.62, Math.PI * 1.42);
  gfx.strokePath();
  gfx.fillStyle(0xe9d5ff, 1);
  gfx.fillTriangle(
    s * 0.96,
    -s * 0.72,
    s * 1.1,
    -s * 0.36,
    s * 0.76,
    -s * 0.42,
  );
  gfx.fillTriangle(
    s * 0.34,
    -s * 0.58,
    s * 0.6,
    -s * 0.34,
    s * 0.28,
    -s * 0.2,
  );
}

/** Sobrecarga Vital: a heart releasing a healing nova. */
function drawVitalOverloadEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  drawVitalityHeartEmblem(gfx, s * 0.78);

  gfx.lineStyle(1.4, 0xc084fc, 0.95);
  const rays = 8;
  for (let i = 0; i < rays; i += 1) {
    const angle = (Math.PI * 2 * i) / rays - Math.PI / 2;
    const inner = s * 0.86;
    const outer = s * 1.16;
    gfx.lineBetween(
      Math.cos(angle) * inner,
      Math.sin(angle) * inner,
      Math.cos(angle) * outer,
      Math.sin(angle) * outer,
    );
  }
  gfx.fillStyle(0xf5f3ff, 0.9);
  gfx.fillCircle(0, 0, Math.max(1.5, s * 0.08));
}

/** Pacto de Cristal: a faceted amethyst shard with a bright inner facet. */
function drawCrystalPactEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const shard: Point2D[] = [
    { x: 0, y: -s * 1.06 },
    { x: s * 0.6, y: -s * 0.28 },
    { x: s * 0.34, y: s * 1.02 },
    { x: -s * 0.34, y: s * 1.02 },
    { x: -s * 0.6, y: -s * 0.28 },
  ];
  gfx.fillStyle(0x7c3aed, 1);
  gfx.fillPoints(shard, true);
  gfx.lineStyle(1.2, 0xf5f3ff, 0.9);
  gfx.strokePoints(shard, true);

  const leftFacet: Point2D[] = [
    { x: 0, y: -s * 1.06 },
    { x: 0, y: s * 1.02 },
    { x: -s * 0.34, y: s * 1.02 },
    { x: -s * 0.6, y: -s * 0.28 },
  ];
  gfx.fillStyle(0xb794f5, 0.72);
  gfx.fillPoints(leftFacet, true);

  gfx.lineStyle(1, 0xe9d5ff, 0.7);
  gfx.lineBetween(0, -s * 1.06, 0, s * 1.02);
  gfx.lineBetween(-s * 0.6, -s * 0.28, s * 0.6, -s * 0.28);
  gfx.fillStyle(0xffffff, 0.85);
  gfx.fillCircle(-s * 0.22, -s * 0.5, Math.max(1.2, s * 0.07));
}

/** Eco Temporal: a clock face trailing two echo arcs. */
function drawTemporalEchoEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.fillStyle(0x1e1136, 1);
  gfx.fillCircle(-s * 0.2, 0, s * 0.74);
  gfx.lineStyle(1.6, 0xc4b5fd, 1);
  gfx.strokeCircle(-s * 0.2, 0, s * 0.74);

  gfx.lineStyle(Math.max(1.5, s * 0.16), 0xf5f3ff, 1);
  gfx.lineBetween(-s * 0.2, 0, -s * 0.2, -s * 0.44);
  gfx.lineBetween(-s * 0.2, 0, s * 0.16, s * 0.16);
  gfx.fillStyle(0xe9d5ff, 1);
  gfx.fillCircle(-s * 0.2, 0, Math.max(1.4, s * 0.09));

  gfx.lineStyle(1.5, 0xa855f7, 0.9);
  gfx.beginPath();
  gfx.arc(-s * 0.2, 0, s * 0.98, -0.72, 0.72);
  gfx.strokePath();
  gfx.lineStyle(1.2, 0xc084fc, 0.6);
  gfx.beginPath();
  gfx.arc(-s * 0.2, 0, s * 1.16, -0.6, 0.6);
  gfx.strokePath();
}

/** Imán Gravitacional: a magnet pulling an orbiting shard. */
function drawGravitationalMagnetEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  drawHorseshoeMagnetEmblem(gfx, s * 0.72);

  gfx.lineStyle(1, 0xa855f7, 0.8);
  gfx.strokeEllipse(0, s * 0.12, s * 2.1, s * 0.9);
  gfx.fillStyle(0xe9d5ff, 1);
  gfx.fillCircle(s * 0.9, s * 0.36, Math.max(1.4, s * 0.11));
  gfx.fillStyle(0xa855f7, 1);
  gfx.fillCircle(-s * 0.94, -s * 0.12, Math.max(1.2, s * 0.08));
}

/** Alquimia Bélica: an alembic over a coin, gold for gold spent in war. */
function drawWarAlchemyEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  // Alembic body
  const body: Point2D[] = [
    { x: -s * 0.18, y: -s * 0.62 },
    { x: s * 0.18, y: -s * 0.62 },
    { x: s * 0.18, y: -s * 0.16 },
    { x: s * 0.56, y: s * 0.42 },
    { x: s * 0.3, y: s * 0.8 },
    { x: -s * 0.3, y: s * 0.8 },
    { x: -s * 0.56, y: s * 0.42 },
    { x: -s * 0.18, y: -s * 0.16 },
  ];
  gfx.fillStyle(0x2a1636, 1);
  gfx.fillPoints(body, true);
  gfx.lineStyle(1.3, 0xe9d5ff, 0.92);
  gfx.strokePoints(body, true);

  // Liquid metal
  const brew: Point2D[] = [
    { x: -s * 0.44, y: s * 0.3 },
    { x: s * 0.44, y: s * 0.3 },
    { x: s * 0.28, y: s * 0.72 },
    { x: -s * 0.28, y: s * 0.72 },
  ];
  gfx.fillStyle(UI_THEME.gold, 0.92);
  gfx.fillPoints(brew, true);

  // Neck ring + floating coin
  gfx.fillStyle(UI_THEME.bronze, 1);
  gfx.fillRoundedRect(-s * 0.24, -s * 0.7, s * 0.48, s * 0.12, 2);
  gfx.fillStyle(UI_THEME.gold, 1);
  gfx.fillCircle(0, -s * 0.94, s * 0.2);
  gfx.lineStyle(1, 0xfff3c4, 0.9);
  gfx.strokeCircle(0, -s * 0.94, s * 0.2);

  // Arcane sparkle
  gfx.fillStyle(0xf5f3ff, 0.9);
  gfx.fillTriangle(s * 0.62, -s * 0.5, s * 0.74, -s * 0.2, s * 0.5, -s * 0.18);
}

/** Viajero Cronológico: an hourglass inside a ticking orbit. */
function drawChronoEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.fillStyle(0xcffafe, 0.95);
  gfx.fillTriangle(-s * 0.5, -s * 0.72, s * 0.5, -s * 0.72, 0, 0);
  gfx.fillTriangle(-s * 0.5, s * 0.72, s * 0.5, s * 0.72, 0, 0);
  gfx.lineStyle(1.2, 0xf8fafc, 0.95);
  gfx.strokeTriangle(-s * 0.5, -s * 0.72, s * 0.5, -s * 0.72, 0, 0);
  gfx.strokeTriangle(-s * 0.5, s * 0.72, s * 0.5, s * 0.72, 0, 0);
  gfx.fillStyle(0x0f3b44, 1);
  gfx.fillRect(-s * 0.58, -s * 0.88, s * 1.16, s * 0.16);
  gfx.fillRect(-s * 0.58, s * 0.72, s * 1.16, s * 0.16);
  gfx.fillStyle(0x22d3ee, 1);
  gfx.fillCircle(0, 0, Math.max(1.4, s * 0.1));
  gfx.lineStyle(1, 0x4fd1c5, 0.8);
  gfx.beginPath();
  gfx.arc(0, 0, s * 1.02, -0.95, 0.95);
  gfx.strokePath();
  gfx.fillStyle(0xe6fffb, 1);
  gfx.fillTriangle(
    s * 0.94,
    s * 0.72,
    s * 1.12,
    s * 0.44,
    s * 0.76,
    s * 0.4,
  );
}

/** Berserker Primitivo: crossed flint spears over a carved tusk. */
function drawBerserkerEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.lineStyle(Math.max(1.6, s * 0.16), 0xd97706, 1);
  gfx.lineBetween(-s * 0.55, s * 0.82, s * 0.32, -s * 0.5);
  gfx.lineBetween(s * 0.55, s * 0.82, -s * 0.32, -s * 0.5);

  gfx.fillStyle(0xffedd5, 1);
  gfx.fillTriangle(s * 0.32, -s * 0.5, s * 0.7, -s * 0.98, s * 0.1, -s * 0.74);
  gfx.fillTriangle(-s * 0.32, -s * 0.5, -s * 0.7, -s * 0.98, -s * 0.1, -s * 0.74);
  gfx.lineStyle(1, 0x7c2d12, 0.9);
  gfx.strokeTriangle(s * 0.32, -s * 0.5, s * 0.7, -s * 0.98, s * 0.1, -s * 0.74);
  gfx.strokeTriangle(-s * 0.32, -s * 0.5, -s * 0.7, -s * 0.98, -s * 0.1, -s * 0.74);

  gfx.fillStyle(0x7c2d12, 1);
  gfx.fillCircle(0, s * 0.2, s * 0.34);
  gfx.lineStyle(1.3, 0xfb923c, 0.95);
  gfx.strokeCircle(0, s * 0.2, s * 0.34);
  gfx.fillStyle(0xfde68a, 0.95);
  gfx.fillTriangle(-s * 0.16, s * 0.32, s * 0.16, s * 0.32, 0, -s * 0.06);
}

/** Tecnomante: a hex core with a pulsing circuit square. */
function drawTechnoEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const hex: Point2D[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    hex.push({ x: Math.cos(angle) * s * 0.84, y: Math.sin(angle) * s * 0.84 });
  }
  gfx.fillStyle(0x1e1b4b, 1);
  gfx.fillPoints(hex, true);
  gfx.lineStyle(1.6, 0x22d3ee, 0.95);
  gfx.strokePoints(hex, true);

  gfx.fillStyle(0xc084fc, 0.95);
  gfx.fillRect(-s * 0.2, -s * 0.2, s * 0.4, s * 0.4);
  gfx.lineStyle(1, 0xf5d0fe, 0.95);
  gfx.strokeRect(-s * 0.2, -s * 0.2, s * 0.4, s * 0.4);
  gfx.fillStyle(0xffffff, 0.95);
  gfx.fillCircle(0, 0, Math.max(1.3, s * 0.09));

  gfx.lineStyle(1.4, 0x67e8f9, 0.9);
  gfx.lineBetween(-s * 0.84, 0, -s * 0.46, 0);
  gfx.lineBetween(s * 0.46, 0, s * 0.84, 0);
  gfx.lineBetween(0, -s * 0.84, 0, -s * 0.46);
  gfx.lineBetween(0, s * 0.46, 0, s * 0.84);
}

/** Alcance: a reticle with four range ticks. */
function drawReticleEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.lineStyle(1.5, 0xf8fafc, 0.95);
  gfx.strokeCircle(0, 0, s * 0.6);
  gfx.lineStyle(1.3, 0xfbbf24, 0.9);
  gfx.strokeCircle(0, 0, s * 0.88);
  gfx.lineStyle(1.8, 0xfbbf24, 1);
  gfx.lineBetween(-s * 0.72, 0, -s * 0.4, 0);
  gfx.lineBetween(s * 0.4, 0, s * 0.72, 0);
  gfx.lineBetween(0, -s * 0.72, 0, -s * 0.4);
  gfx.lineBetween(0, s * 0.4, 0, s * 0.72);
  gfx.fillStyle(0xf59e0b, 0.95);
  gfx.fillCircle(0, 0, Math.max(1.4, s * 0.14));
}

/** Lanza de Sílex: a knapped flint spear with bronze binding. */
function drawFlintSpearEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.lineStyle(Math.max(1.5, s * 0.12), 0x8b5a2b, 1);
  gfx.lineBetween(-s * 0.86, s * 0.86, s * 0.66, -s * 0.66);

  gfx.fillStyle(0xd9a45b, 1);
  gfx.fillCircle(s * 0.3, -s * 0.3, Math.max(1.4, s * 0.12));

  const head: Point2D[] = [
    { x: s * 0.55, y: -s * 0.55 },
    { x: s * 0.62, y: -s * 1.02 },
    { x: s * 1.05, y: -s * 0.6 },
    { x: s * 0.72, y: -s * 0.42 },
  ];
  gfx.fillStyle(0xc9c3b5, 1);
  gfx.fillPoints(head, true);
  gfx.lineStyle(1.2, 0xf4efe2, 0.95);
  gfx.strokePoints(head, true);
  gfx.fillStyle(0xf4efe2, 0.9);
  gfx.fillTriangle(s * 0.62, -s * 0.95, s * 0.98, -s * 0.62, s * 0.7, -s * 0.55);
  gfx.fillStyle(0x6f6a5f, 0.8);
  gfx.fillTriangle(s * 0.58, -s * 0.58, s * 0.74, -s * 0.45, s * 0.66, -s * 0.72);
}

/** Lluvia de Flechas: three flaming arrows falling into a marked zone. */
function drawArrowRainEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  const arrows: Point2D[] = [
    { x: -s * 0.52, y: -s * 0.5 },
    { x: 0, y: -s * 0.78 },
    { x: s * 0.52, y: -s * 0.5 },
  ];

  for (let i = 0; i < arrows.length; i += 1) {
    const { x, y } = arrows[i];
    gfx.lineStyle(Math.max(1.3, s * 0.09), 0xffd166, 1);
    gfx.lineBetween(x, y, x, s * 0.4);
    gfx.fillStyle(0xff8c1a, 1);
    gfx.fillTriangle(x - s * 0.15, s * 0.34, x + s * 0.15, s * 0.34, x, s * 0.72);
    gfx.lineStyle(1, 0xfff3c4, 0.9);
    gfx.strokeTriangle(x - s * 0.15, s * 0.34, x + s * 0.15, s * 0.34, x, s * 0.72);
    gfx.fillStyle(0x7f1d1d, 1);
    gfx.fillTriangle(x, y, x - s * 0.13, y + s * 0.16, x, y + s * 0.1);
    gfx.fillTriangle(x, y, x + s * 0.13, y + s * 0.16, x, y + s * 0.1);
  }

  gfx.lineStyle(1.2, 0xffb347, 0.75);
  gfx.strokeEllipse(0, s * 0.76, s * 1.5, s * 0.34);
}

/** Salva de Micro-Misiles: a homing missile over its curved pursuit arc. */
function drawMicroMissileEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.lineStyle(1.4, 0x22d3ee, 0.9);
  gfx.beginPath();
  gfx.arc(-s * 0.2, s * 0.2, s * 0.82, -1.15, 0.95);
  gfx.strokePath();

  gfx.fillStyle(0xffd166, 0.9);
  gfx.fillTriangle(-s * 0.14, s * 0.5, s * 0.14, s * 0.5, 0, s * 0.98);

  gfx.fillStyle(0xdbeafe, 1);
  gfx.fillRoundedRect(-s * 0.23, -s * 0.38, s * 0.46, s * 0.94, s * 0.15);
  gfx.fillStyle(0x93c5fd, 1);
  gfx.fillRect(-s * 0.23, s * 0.02, s * 0.46, s * 0.16);

  gfx.fillStyle(0xe879f9, 1);
  gfx.fillTriangle(-s * 0.23, -s * 0.38, s * 0.23, -s * 0.38, 0, -s * 0.94);
  gfx.lineStyle(1, 0xf5d0fe, 0.9);
  gfx.strokeTriangle(-s * 0.23, -s * 0.38, s * 0.23, -s * 0.38, 0, -s * 0.94);

  gfx.fillStyle(0x22d3ee, 1);
  gfx.fillTriangle(-s * 0.23, s * 0.18, -s * 0.52, s * 0.58, -s * 0.23, s * 0.52);
  gfx.fillTriangle(s * 0.23, s * 0.18, s * 0.52, s * 0.58, s * 0.23, s * 0.52);

  gfx.fillStyle(0xffffff, 0.9);
  gfx.fillCircle(-s * 0.34, -s * 0.6, Math.max(1.2, s * 0.08));
  gfx.fillStyle(0x22d3ee, 0.9);
  gfx.fillCircle(s * 0.58, -s * 0.56, Math.max(1.2, s * 0.08));
}

/** Piedras Orbitales: jagged stone shards circling a glowing core. */
function drawOrbitStoneEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.lineStyle(1.2, 0x8ff5ea, 0.5);
  gfx.strokeEllipse(0, 0, s * 2, s * 1.28);

  gfx.fillStyle(0x2b3552, 1);
  gfx.fillCircle(0, 0, s * 0.5);
  gfx.lineStyle(1.3, 0xfbbf24, 0.9);
  gfx.strokeCircle(0, 0, s * 0.5);
  gfx.fillStyle(0xfde68a, 1);
  gfx.fillCircle(0, 0, Math.max(1.6, s * 0.2));

  const shards = [
    { x: s * 0.94, y: 0, r: s * 0.3 },
    { x: -s * 0.56, y: -s * 0.44, r: s * 0.24 },
    { x: -s * 0.5, y: s * 0.48, r: s * 0.2 },
  ];
  const radii = [1, 0.78, 1.02, 0.82, 1, 0.74];
  for (let i = 0; i < shards.length; i += 1) {
    const shard = shards[i];
    const points: Point2D[] = [];
    for (let p = 0; p < radii.length; p += 1) {
      const angle = (Math.PI * 2 * p) / radii.length - Math.PI / 6;
      points.push({
        x: shard.x + Math.cos(angle) * shard.r * radii[p],
        y: shard.y + Math.sin(angle) * shard.r * radii[p],
      });
    }
    gfx.fillStyle(0xcbb79a, 1);
    gfx.fillPoints(points, true);
    gfx.lineStyle(1, 0x6f5f49, 0.95);
    gfx.strokePoints(points, true);
  }
}

/**
 * Cataclismo button icon: a bright energetic core, eight radial impact spikes
 * and a double shockwave ring. Gold/cyan when castable, muted otherwise.
 */
export function createCataclysmIcon(
  scene: Phaser.Scene,
  x: number,
  y: number,
  size: number,
  ready: boolean,
  dimmed = false,
): Phaser.GameObjects.Graphics {
  const gfx = scene.add.graphics({ x, y });
  paintCataclysmIcon(gfx, size, ready, dimmed);
  return gfx;
}

/** Repaints the Cataclysm icon in place when the Ulti state changes. */
export function paintCataclysmIcon(
  gfx: Phaser.GameObjects.Graphics,
  size: number,
  ready: boolean,
  dimmed = false,
): void {
  gfx.clear();
  const r = size * 0.5;
  const alpha = dimmed ? 0.34 : ready ? 0.98 : 0.66;
  const gold = ready ? 0xffe9a8 : 0xc4b083;
  const cyan = ready ? 0x8ff5ea : 0x7f9aa8;
  const core = ready ? 0xfff3c4 : dimmed ? 0x8a97a5 : 0xbcd6de;

  // Double shockwave: outer gold wave plus the tighter cyan wave.
  gfx.lineStyle(Math.max(1.2, r * 0.1), gold, alpha);
  gfx.strokeCircle(0, 0, r * 0.94);
  gfx.lineStyle(Math.max(1, r * 0.07), cyan, alpha * 0.85);
  gfx.strokeCircle(0, 0, r * 0.74);

  // Eight radial spikes, alternating gold and cyan around the core.
  for (let i = 0; i < 8; i += 1) {
    const angle = (Math.PI * 2 * i) / 8 - Math.PI / 2;
    const perp = angle + Math.PI / 2;
    const innerR = r * 0.24;
    const outerR = r * (i % 2 === 0 ? 0.62 : 0.54);
    const halfWidth = r * 0.1;
    gfx.fillStyle(i % 2 === 0 ? gold : cyan, alpha);
    gfx.fillTriangle(
      Math.cos(angle) * innerR + Math.cos(perp) * halfWidth,
      Math.sin(angle) * innerR + Math.sin(perp) * halfWidth,
      Math.cos(angle) * innerR - Math.cos(perp) * halfWidth,
      Math.sin(angle) * innerR - Math.sin(perp) * halfWidth,
      Math.cos(angle) * outerR,
      Math.sin(angle) * outerR,
    );
  }

  // Glowing energetic core.
  gfx.fillStyle(core, dimmed ? 0.12 : 0.26);
  gfx.fillCircle(0, 0, r * 0.44);
  gfx.fillStyle(core, dimmed ? 0.35 : 0.88);
  gfx.fillCircle(0, 0, r * 0.25);
  gfx.fillStyle(0xffffff, dimmed ? 0.3 : 0.95);
  gfx.fillCircle(0, 0, r * 0.11);
}

/** Carga de Ulti: a charged core with eight rays. */
function drawUltimateCoreEmblem(gfx: Phaser.GameObjects.Graphics, s: number): void {
  gfx.fillStyle(0x3b0764, 1);
  gfx.fillCircle(0, 0, s * 0.58);
  gfx.lineStyle(1.5, 0xe9d5ff, 0.95);
  gfx.strokeCircle(0, 0, s * 0.58);
  gfx.fillStyle(0xfde047, 1);
  gfx.fillCircle(0, 0, Math.max(1.6, s * 0.22));
  gfx.lineStyle(1.4, 0xc084fc, 0.95);
  for (let i = 0; i < 8; i += 1) {
    const angle = (Math.PI * 2 * i) / 8;
    gfx.lineBetween(
      Math.cos(angle) * s * 0.68,
      Math.sin(angle) * s * 0.68,
      Math.cos(angle) * s * 1.02,
      Math.sin(angle) * s * 1.02,
    );
  }
}
