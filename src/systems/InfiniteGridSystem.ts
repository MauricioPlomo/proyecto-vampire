import Phaser from 'phaser';
import { publicAssets } from 'virtual:public-assets';
import { getCustomSpriteKey, normalizePublicAssetPath, parseHexColor } from '../config';
import type { GameConfig } from '../core/types';
import { getLogicalViewport, getRenderDpr } from '../ui/theme';

export interface FloorLayerPlan {
  showBackTile: boolean;
  backAlpha: number;
  showFrontTile: boolean;
  frontAlpha: number;
  showGrid: boolean;
  gridAlpha: number;
}

/**
 * Computes layer visibility and alpha weights for an era floor transition between
 * repeatable TileSprite textures and the procedural grid fallback.
 */
export function computeFloorTransitionState(
  hasFromTexture: boolean,
  hasToTexture: boolean,
  progress: number,
): FloorLayerPlan {
  const t = Math.max(0, Math.min(1, progress));
  if (t >= 1) {
    return {
      showBackTile: false,
      backAlpha: 0,
      showFrontTile: hasToTexture,
      frontAlpha: hasToTexture ? 1 : 0,
      showGrid: !hasToTexture,
      gridAlpha: hasToTexture ? 0 : 1,
    };
  }

  if (hasFromTexture && hasToTexture) {
    return {
      showBackTile: true,
      backAlpha: 1,
      showFrontTile: true,
      frontAlpha: t,
      showGrid: false,
      gridAlpha: 0,
    };
  }

  if (!hasFromTexture && hasToTexture) {
    return {
      showBackTile: false,
      backAlpha: 0,
      showFrontTile: true,
      frontAlpha: t,
      showGrid: true,
      gridAlpha: 1 - t,
    };
  }

  if (hasFromTexture && !hasToTexture) {
    return {
      showBackTile: true,
      backAlpha: 1 - t,
      showFrontTile: false,
      frontAlpha: 0,
      showGrid: true,
      gridAlpha: t,
    };
  }

  return {
    showBackTile: false,
    backAlpha: 0,
    showFrontTile: false,
    frontAlpha: 0,
    showGrid: true,
    gridAlpha: 1,
  };
}

/**
 * Renders repeatable TileSprite era floors when public/assets/floors/<eraId>.png
 * exists in BootScene's manifest, keeping the viewport-culled procedural grid as
 * an automatic fallback and supporting smooth crossfades across eras.
 */
export class InfiniteGridSystem {
  private readonly scene: Phaser.Scene;
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly availableAssets: Set<string>;
  private readonly cellSize: number;
  private readonly majorEvery: number;
  private readonly gridLineAlpha: number;
  private readonly majorGridLineAlpha: number;

  private floorBackTile?: Phaser.GameObjects.TileSprite;
  private floorFrontTile?: Phaser.GameObjects.TileSprite;
  private hasVisibleTileFloor = false;

  private gridColor: number;
  private majorGridColor: number;
  private axisColor: number;
  private paletteDirty = false;

  private lastStartCol = Number.NaN;
  private lastEndCol = Number.NaN;
  private lastStartRow = Number.NaN;
  private lastEndRow = Number.NaN;

  constructor(scene: Phaser.Scene, worldConfig: GameConfig['world']) {
    this.scene = scene;
    this.availableAssets = new Set(publicAssets);
    this.graphics = scene.add.graphics().setDepth(0.2);
    this.cellSize = worldConfig.gridCellSize;
    this.majorEvery = worldConfig.majorGridEvery;
    this.gridColor = parseHexColor(worldConfig.gridColor);
    this.majorGridColor = parseHexColor(worldConfig.majorGridColor);
    this.axisColor = parseHexColor(worldConfig.axisColor);
    this.gridLineAlpha = worldConfig.gridLineAlpha;
    this.majorGridLineAlpha = worldConfig.majorGridLineAlpha;
  }

  /** Switches immediately to the specified era floor texture (or fallback grid). */
  public setEraFloorImmediate(eraId: string, floorSpritePath?: string): void {
    this.setEraFloor(eraId, eraId, 1, floorSpritePath, floorSpritePath);
  }

  /**
   * Configures floor TileSprite layers and fallback grid alpha during an era
   * transition (`progress` in `0..1`).
   */
  public setEraFloor(
    fromEraId: string,
    toEraId: string,
    progress: number,
    fromFloorPath?: string,
    toFloorPath?: string,
  ): void {
    const toKey = this.resolveFloorTextureKey(toEraId, toFloorPath);
    const transitioning =
      progress < 1 && (fromEraId !== toEraId || fromFloorPath !== toFloorPath);
    const fromKey = transitioning
      ? this.resolveFloorTextureKey(fromEraId, fromFloorPath)
      : null;

    const plan = computeFloorTransitionState(fromKey !== null, toKey !== null, progress);

    if (plan.showBackTile && fromKey) {
      const backTile = this.ensureTileSprite('back', fromKey);
      backTile.setAlpha(plan.backAlpha).setVisible(true);
    } else {
      this.floorBackTile?.setVisible(false);
    }

    if (plan.showFrontTile && toKey) {
      const frontTile = this.ensureTileSprite('front', toKey);
      frontTile.setAlpha(plan.frontAlpha).setVisible(true);
    } else {
      this.floorFrontTile?.setVisible(false);
    }

    const wasGridHidden = !this.graphics.visible;
    this.graphics.setAlpha(plan.gridAlpha).setVisible(plan.showGrid);
    if (plan.showGrid && wasGridHidden) {
      this.paletteDirty = true;
    }
    this.hasVisibleTileFloor = plan.showBackTile || plan.showFrontTile;
  }

  /** Updates grid colors during era transitions and marks the grid for redraw. */
  public setPalette(gridColor: number, majorGridColor: number, axisColor: number): void {
    if (
      this.gridColor === gridColor &&
      this.majorGridColor === majorGridColor &&
      this.axisColor === axisColor
    ) {
      return;
    }

    this.gridColor = gridColor;
    this.majorGridColor = majorGridColor;
    this.axisColor = axisColor;
    this.paletteDirty = true;
  }

  /** Updates TileSprite scroll alignment and redraws visible fallback grid lines when needed. */
  public update(camera: Phaser.Cameras.Scene2D.Camera): void {
    const view = camera.worldView;
    const zoom = Math.max(0.1, camera.zoom || 1);
    const invZoom = 1 / zoom;
    const hasView = Boolean(view && view.width > 0 && view.height > 0);
    const midX = hasView ? (view.left + view.right) * 0.5 : camera.scrollX + camera.width * 0.5;
    const midY = hasView ? (view.top + view.bottom) * 0.5 : camera.scrollY + camera.height * 0.5;
    const width = Math.max(hasView ? view.width : 0, camera.width * invZoom);
    const height = Math.max(hasView ? view.height : 0, camera.height * invZoom);
    const left = midX - width * 0.5;
    const top = midY - height * 0.5;
    const right = left + width;
    const bottom = top + height;

    if (this.hasVisibleTileFloor) {
      const pad = Math.ceil(64 * Math.max(1, getRenderDpr() * invZoom));
      const tileX = Math.floor(left - pad);
      const tileY = Math.floor(top - pad);
      const tileW = Math.ceil(width + pad * 2);
      const tileH = Math.ceil(height + pad * 2);
      this.syncTileLayer(this.floorBackTile, tileX, tileY, tileW, tileH);
      this.syncTileLayer(this.floorFrontTile, tileX, tileY, tileW, tileH);
    }

    if (!this.graphics.visible) {
      return;
    }

    const startCol = Math.floor(left / this.cellSize) - 1;
    const endCol = Math.ceil(right / this.cellSize) + 1;
    const startRow = Math.floor(top / this.cellSize) - 1;
    const endRow = Math.ceil(bottom / this.cellSize) + 1;

    if (
      !this.paletteDirty &&
      startCol === this.lastStartCol &&
      endCol === this.lastEndCol &&
      startRow === this.lastStartRow &&
      endRow === this.lastEndRow
    ) {
      return;
    }

    this.paletteDirty = false;
    this.lastStartCol = startCol;
    this.lastEndCol = endCol;
    this.lastStartRow = startRow;
    this.lastEndRow = endRow;

    this.redraw(startCol, endCol, startRow, endRow);
  }

  public destroy(): void {
    this.floorBackTile?.destroy();
    this.floorFrontTile?.destroy();
    this.graphics.destroy();
  }

  private resolveFloorTextureKey(eraId: string, floorSpritePath?: string): string | null {
    const normalized = normalizePublicAssetPath(
      floorSpritePath ?? `public/assets/floors/${eraId}.png`,
    );
    if (!normalized || !this.availableAssets.has(normalized)) {
      return null;
    }
    const key = getCustomSpriteKey(normalized);
    return this.scene.textures.exists(key) ? key : null;
  }

  private ensureTileSprite(
    layer: 'back' | 'front',
    textureKey: string,
  ): Phaser.GameObjects.TileSprite {
    const existing = layer === 'back' ? this.floorBackTile : this.floorFrontTile;
    if (existing) {
      if (existing.texture.key !== textureKey) {
        existing.setTexture(textureKey);
      }
      return existing;
    }

    const viewport = getLogicalViewport(this.scene.scale);
    const initW = Math.max(256, Math.ceil(viewport.width * 1.25) + 128);
    const initH = Math.max(256, Math.ceil(viewport.height * 1.25) + 128);
    const tile = this.scene.add
      .tileSprite(0, 0, initW, initH, textureKey)
      .setOrigin(0, 0)
      .setDepth(layer === 'back' ? 0 : 0.1)
      .setVisible(false);

    if (layer === 'back') {
      this.floorBackTile = tile;
    } else {
      this.floorFrontTile = tile;
    }
    return tile;
  }

  private syncTileLayer(
    tile: Phaser.GameObjects.TileSprite | undefined,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    if (!tile || !tile.visible) {
      return;
    }
    if (tile.width !== width || tile.height !== height) {
      tile.setSize(width, height);
    }
    tile.setPosition(x, y);
    tile.setTilePosition(x, y);
  }

  private redraw(startCol: number, endCol: number, startRow: number, endRow: number): void {
    const minX = startCol * this.cellSize;
    const maxX = endCol * this.cellSize;
    const minY = startRow * this.cellSize;
    const maxY = endRow * this.cellSize;

    this.graphics.clear();

    this.drawGridPass(startCol, endCol, startRow, endRow, minX, maxX, minY, maxY, false);
    this.drawGridPass(startCol, endCol, startRow, endRow, minX, maxX, minY, maxY, true);

    // Highlight world origin axes (x = 0, y = 0) and origin ring when in view.
    this.graphics.lineStyle(2, this.axisColor, 1);
    this.graphics.beginPath();
    if (startCol <= 0 && endCol >= 0) {
      this.graphics.moveTo(0, minY);
      this.graphics.lineTo(0, maxY);
    }
    if (startRow <= 0 && endRow >= 0) {
      this.graphics.moveTo(minX, 0);
      this.graphics.lineTo(maxX, 0);
    }
    this.graphics.strokePath();

    if (startCol <= 0 && endCol >= 0 && startRow <= 0 && endRow >= 0) {
      this.graphics.strokeCircle(0, 0, 8);
    }
  }

  private drawGridPass(
    startCol: number,
    endCol: number,
    startRow: number,
    endRow: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    majorOnly: boolean,
  ): void {
    const color = majorOnly ? this.majorGridColor : this.gridColor;
    const alpha = majorOnly ? this.majorGridLineAlpha : this.gridLineAlpha;
    const width = majorOnly ? 1.5 : 1;

    this.graphics.lineStyle(width, color, alpha);
    this.graphics.beginPath();

    for (let col = startCol; col <= endCol; col += 1) {
      if (col === 0) continue;
      const isMajor = col % this.majorEvery === 0;
      if (isMajor !== majorOnly) continue;
      const x = col * this.cellSize;
      this.graphics.moveTo(x, minY);
      this.graphics.lineTo(x, maxY);
    }

    for (let row = startRow; row <= endRow; row += 1) {
      if (row === 0) continue;
      const isMajor = row % this.majorEvery === 0;
      if (isMajor !== majorOnly) continue;
      const y = row * this.cellSize;
      this.graphics.moveTo(minX, y);
      this.graphics.lineTo(maxX, y);
    }

    this.graphics.strokePath();
  }
}
