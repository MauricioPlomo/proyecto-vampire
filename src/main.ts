import Phaser from 'phaser';
import { gameConfig } from './config';
import { BootScene } from './scenes/BootScene';
import { GameOverScene } from './scenes/GameOverScene';
import { GameScene } from './scenes/GameScene';
import { MenuScene } from './scenes/MenuScene';
import { UIScene } from './scenes/UIScene';
import { computeCanvasBuffer, getRenderDpr } from './ui/theme';

function getParentViewport(): { cssWidth: number; cssHeight: number } {
  const parentEl = document.getElementById('game');
  const cssWidth = Math.max(
    1,
    Math.round(parentEl?.clientWidth || window.innerWidth || gameConfig.display.width),
  );
  const cssHeight = Math.max(
    1,
    Math.round(parentEl?.clientHeight || window.innerHeight || gameConfig.display.height),
  );
  return { cssWidth, cssHeight };
}

const initialDpr = getRenderDpr();
const initialViewport = getParentViewport();
const initialBuffer = computeCanvasBuffer(
  initialViewport.cssWidth,
  initialViewport.cssHeight,
  initialDpr,
);

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game',
  // Integer CSS box x dpr: the backing store and the CSS size stay on the same
  // grid, so the UI camera maps 1 CSS px to exactly dpr device px.
  width: initialBuffer.bufferWidth,
  height: initialBuffer.bufferHeight,
  backgroundColor: gameConfig.display.backgroundColor,
  render: {
    antialias: true,
    antialiasGL: true,
    roundPixels: false,
  },
  scale: {
    mode: Phaser.Scale.NONE,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    zoom: initialBuffer.zoom,
  },
  input: {
    activePointers: 3,
    touch: true,
  },
  // No Phaser physics system: movement and collisions will use custom math.
  scene: [BootScene, MenuScene, GameScene, UIScene, GameOverScene],
};

const game = new Phaser.Game(config);

/**
 * Phaser owns the canvas CSS size (buffer * zoom). Recomputing both together
 * keeps whole CSS pixels and a buffer of exactly `css * dpr`, so a fractional
 * device pixel ratio never stretches the canvas between device pixels.
 */
const syncHiDpiCanvas = (): void => {
  const dpr = getRenderDpr();
  const { cssWidth, cssHeight } = getParentViewport();
  const next = computeCanvasBuffer(cssWidth, cssHeight, dpr);

  if (Math.abs(game.scale.zoom - next.zoom) > 1e-6) {
    game.scale.setZoom(next.zoom);
  }
  if (game.scale.width !== next.bufferWidth || game.scale.height !== next.bufferHeight) {
    game.scale.resize(next.bufferWidth, next.bufferHeight);
  }
};

window.addEventListener('resize', syncHiDpiCanvas);
window.addEventListener('orientationchange', syncHiDpiCanvas);
window.visualViewport?.addEventListener('resize', syncHiDpiCanvas);

Object.assign(window, { game });
