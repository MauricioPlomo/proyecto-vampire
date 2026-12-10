/**
 * Smoke test del build servido: arranca el menú, empieza una expedición, abre la
 * subida de nivel y deja capturas. Falla (exit 1) con cualquier error de página,
 * con un renderer que no sea WebGL o con una escena que no llegue a estar activa.
 *
 * Instalación (Playwright NO es dependencia del proyecto, no toca package.json):
 *   npm i --no-save playwright
 *   npx playwright install chromium        # o usa el Chrome instalado: --channel=chrome
 *
 * Uso:
 *   npm run dev -- --port 5199             # en otra terminal
 *   node scripts/smoke.mjs http://localhost:5199/
 *   node scripts/smoke.mjs https://mauricioplomo.github.io/proyecto-vampire/ --dpr=2 --channel=chrome
 *
 * Opciones: --dpr=<n> (densidad, por defecto 1), --width=<px>, --height=<px>,
 * --channel=<chrome|msedge|...> (usa un navegador instalado en vez de chromium),
 * --out=<carpeta> (por defecto tmp-art, está en .gitignore).
 */
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const url = args.find((arg) => arg.startsWith('http')) ?? 'http://localhost:5199/';
const flag = (name, fallback) => {
  const found = args.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};

const dpr = Number(flag('dpr', '1')) || 1;
const width = Number(flag('width', '1280')) || 1280;
const height = Number(flag('height', '800')) || 800;
const channel = flag('channel', '');
const out = flag('out', 'tmp-art');

const browser = await chromium.launch(channel ? { channel } : {});
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
const page = await context.newPage();

const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});

const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.isRunning, null, { timeout: 20000 });
await page.waitForTimeout(2200);

const menu = await page.evaluate(() => ({
  renderer: window.game.config.renderType === 2 ? 'webgl' : 'canvas',
  scenes: window.game.scene.getScenes(true).map((scene) => scene.sys.settings.key),
  dpr: window.devicePixelRatio,
  canvas: [window.game.canvas.width, window.game.canvas.height],
  cssZoom: Number(window.game.scale.zoom.toFixed(4)),
  faces: [...document.fonts]
    .filter((face) => face.status === 'loaded')
    .map((face) => `${face.family.replace(/"/g, '')}:${face.weight}`),
}));
await page.screenshot({ path: `${out}/smoke-menu-${dpr}x.png` });
check('renderer webgl', menu.renderer === 'webgl', menu.renderer);
check('menú activo', menu.scenes.includes('MenuScene'), menu.scenes.join(','));
check('pesos 700 cargados', menu.faces.includes('Plus Jakarta Sans:700') && menu.faces.includes('Cinzel:700'), menu.faces.join(','));

// Expedición + cierre del Pacto inicial + subida de nivel.
await page.evaluate(() => window.game.scene.getScene('MenuScene').tryStartRun());
await page.waitForTimeout(1800);
await page.evaluate(() => {
  const ui = window.game.scene.getScene('UIScene');
  if (typeof ui?.selectArcana === 'function') ui.selectArcana(0);
});
await page.waitForTimeout(600);
await page.evaluate(() => window.game.events.emit('debug-level-up'));
await page.waitForTimeout(800);

const run = await page.evaluate(() => {
  const ui = window.game.scene.getScene('UIScene');
  const state = window.game.registry.get('gameState');
  const game = window.game.scene.getScene('GameScene');
  return {
    scenes: window.game.scene.getScenes(true).map((scene) => scene.sys.settings.key),
    modal: ui?.activeModal ?? null,
    weaponLevels: state?.weaponLevels ?? null,
    cameraZoom: game ? Number(game.cameras.main.zoom.toFixed(3)) : null,
    floatingResolution: game ? game.floatingTextSystem?.items?.[0]?.text?.style?.resolution ?? null : null,
  };
});
await page.screenshot({ path: `${out}/smoke-levelup-${dpr}x.png` });
check('subida de nivel abierta', run.modal === 'levelup', String(run.modal));
check('arma inicial a nivel 1', (run.weaponLevels?.stone ?? 0) === 1, JSON.stringify(run.weaponLevels));
check('sin errores de página', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();

const failed = checks.filter((entry) => !entry.ok);
console.log(JSON.stringify({ url, dpr, canvas: menu.canvas, menu, run, checks, errors }, null, 2));
if (failed.length > 0) {
  console.error(`\nFALLÓ: ${failed.map((entry) => entry.name).join(', ')}`);
  process.exit(1);
}
console.log(`\nOK: ${checks.length} comprobaciones, capturas en ${out}/smoke-*.png`);
