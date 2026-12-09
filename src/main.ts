import Phaser from 'phaser';
import { gameConfig } from './config';
import { BootScene } from './scenes/BootScene';
import { GameOverScene } from './scenes/GameOverScene';
import { GameScene } from './scenes/GameScene';
import { MenuScene } from './scenes/MenuScene';
import { UIScene } from './scenes/UIScene';
import { getRenderDpr } from './ui/theme';

function getParentViewport(): { cssWidth: number; cssHeight: number } {
  const parentEl = document.getElementById('game');
  const cssWidth = Math.max(
    1,
    Math.floor(parentEl?.clientWidth || window.innerWidth || gameConfig.display.width),
  );
  const cssHeight = Math.max(
    1,
    Math.floor(parentEl?.clientHeight || window.innerHeight || gameConfig.display.height),
  );
  return { cssWidth, cssHeight };
}

const initialDpr = getRenderDpr();
const initialViewport = getParentViewport();

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game',
  width: Math.floor(initialViewport.cssWidth * initialDpr),
  height: Math.floor(initialViewport.cssHeight * initialDpr),
  backgroundColor: gameConfig.display.backgroundColor,
  render: {
    antialias: true,
    antialiasGL: true,
    roundPixels: false,
  },
  scale: {
    mode: Phaser.Scale.NONE,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    zoom: 1 / initialDpr,
  },
  input: {
    activePointers: 3,
    touch: true,
  },
  // No Phaser physics system: movement and collisions will use custom math.
  scene: [BootScene, MenuScene, GameScene, UIScene, GameOverScene],
};

const game = new Phaser.Game(config);

const syncHiDpiCanvas = (): void => {
  const dpr = getRenderDpr();
  const { cssWidth, cssHeight } = getParentViewport();
  const targetWidth = Math.max(1, Math.floor(cssWidth * dpr));
  const targetHeight = Math.max(1, Math.floor(cssHeight * dpr));
  const targetZoom = 1 / dpr;

  if (Math.abs(game.scale.zoom - targetZoom) > 1e-4) {
    game.scale.setZoom(targetZoom);
  }
  if (game.scale.width !== targetWidth || game.scale.height !== targetHeight) {
    game.scale.resize(targetWidth, targetHeight);
  }
  if (game.canvas) {
    game.canvas.style.width = `${cssWidth}px`;
    game.canvas.style.height = `${cssHeight}px`;
  }
};

window.addEventListener('resize', syncHiDpiCanvas);
window.addEventListener('orientationchange', syncHiDpiCanvas);
window.visualViewport?.addEventListener('resize', syncHiDpiCanvas);

Object.assign(window, { game });
