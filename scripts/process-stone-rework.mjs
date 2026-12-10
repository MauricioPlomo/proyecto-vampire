/**
 * Rebuilds the Stone-era sprites from the AI-generated JPEGs that still carry a
 * flat magenta (#FF00FF) backdrop.
 *
 * Pipeline per image:
 *   1. flood-fill the magenta backdrop from the borders (JPEG tolerance),
 *   2. despill the magenta channel on the surviving fringe so no pink halo
 *      survives the resize,
 *   3. keep only the largest connected component (drops leftover corner text),
 *   4. trim transparent margins and fit inside the target cell.
 *
 * The two caveman frames are normalised to the same visible height and share
 * the 64x64 cell centre and foot baseline before being packed into the
 * 128x64 walk spritesheet.
 *
 * Sources: raw_sprites/stone_rework/*.jpg (outside public/).
 * Usage: node scripts/process-stone-rework.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC_DIR = path.join('raw_sprites', 'stone_rework');
const OUT_DIR = path.join('public', 'assets', 'entities');

/** Backdrop score is (r + b) / 2 - g, which is ~255 on pure magenta. */
const BACKDROP_SCORE = 70;
/** Anything above this is magenta contamination on the sprite fringe. */
const SPILL_SCORE = 26;
/** Magenta this strong is backdrop, even when enclosed by the silhouette. */
const DROP_SCORE = 100;

const PLAYER_CELL = 64;
const PLAYER_HEIGHT = 54;
const PLAYER_MAX_WIDTH = 60;
const PLAYER_BASELINE_MARGIN = 2;

function magentaScore(r, g, b) {
  return (r + b) / 2 - g;
}

function findSource(prefix) {
  const match = fs
    .readdirSync(SRC_DIR)
    .find((name) => name.startsWith(prefix) && /\.jpe?g$/i.test(name));
  if (!match) {
    throw new Error(`Falta el origen "${prefix}*.jpg" en ${SRC_DIR}/`);
  }
  return path.join(SRC_DIR, match);
}

/** Removes the backdrop and returns the largest opaque component, trimmed. */
async function extractSprite(file) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const channels = info.channels;
  const total = width * height;

  const isBackdrop = (p) => {
    const i = p * channels;
    return magentaScore(data[i], data[i + 1], data[i + 2]) > BACKDROP_SCORE;
  };

  // Flood fill from every border pixel, 4-connected so thin dark outlines
  // cannot leak the matte into the body.
  const background = new Uint8Array(total);
  const stack = new Int32Array(total);
  let stackSize = 0;
  const seed = (p) => {
    if (background[p] === 0 && isBackdrop(p)) {
      background[p] = 1;
      stack[stackSize++] = p;
    }
  };
  for (let x = 0; x < width; x += 1) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (stackSize > 0) {
    const p = stack[--stackSize];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) seed(p - 1);
    if (x < width - 1) seed(p + 1);
    if (y > 0) seed(p - width);
    if (y < height - 1) seed(p + width);
  }

  // Despill the magenta cast of the fringe (JPEG bleed around the outline).
  // Enclosed backdrop (loops of rope, gaps between limbs) is dropped even
  // when the flood fill cannot reach it from the border.
  const rgba = Buffer.alloc(total * 4);
  const alpha = new Uint8Array(total);
  for (let p = 0; p < total; p += 1) {
    const i = p * channels;
    const o = p * 4;
    if (background[p]) {
      continue;
    }
    let r = data[i];
    const g = data[i + 1];
    let b = data[i + 2];
    const score = magentaScore(r, g, b);
    if (score > DROP_SCORE) {
      continue;
    }
    if (score > SPILL_SCORE) {
      const amount = Math.min(1, (score - SPILL_SCORE) / 70) * 0.92;
      r = Math.round(r + (g - r) * amount);
      b = Math.round(b + (g - b) * amount);
    }
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = 255;
    alpha[p] = 255;
  }

  // Contour pixels carry half magenta: kill the channel and fade the alpha so
  // the silhouette stays smooth instead of showing a pink fringe.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (alpha[p] === 0) continue;
      const i = p * channels;
      const score = magentaScore(data[i], data[i + 1], data[i + 2]);
      if (score <= SPILL_SCORE) continue;
      let touchesBackdrop = false;
      for (let dy = -1; dy <= 1 && !touchesBackdrop; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (alpha[ny * width + nx] === 0) {
            touchesBackdrop = true;
            break;
          }
        }
      }
      if (!touchesBackdrop) continue;
      const g = data[i + 1];
      rgba[p * 4] = g;
      rgba[p * 4 + 1] = g;
      rgba[p * 4 + 2] = g;
      const fade = Math.max(0.18, 1 - (score - SPILL_SCORE) / (DROP_SCORE - SPILL_SCORE));
      alpha[p] = Math.round(255 * fade);
      rgba[p * 4 + 3] = alpha[p];
    }
  }

  // Label 8-connected opaque components and keep the biggest one.
  const labels = new Int32Array(total).fill(-1);
  const components = [];
  const queue = new Int32Array(total);
  for (let start = 0; start < total; start += 1) {
    if (rgba[start * 4 + 3] === 0 || labels[start] !== -1) {
      continue;
    }
    const id = components.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    labels[start] = id;
    let size = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    while (head < tail) {
      const p = queue[head++];
      size += 1;
      const x = p % width;
      const y = (p - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const q = ny * width + nx;
          if (labels[q] !== -1 || rgba[q * 4 + 3] === 0) continue;
          labels[q] = id;
          queue[tail++] = q;
        }
      }
    }
    components.push({ id, size, minX, minY, maxX, maxY });
  }

  if (components.length === 0) {
    throw new Error(`Sin píxeles opacos en ${file}`);
  }
  components.sort((a, b) => b.size - a.size);
  const keep = components[0];
  const dropped = components.slice(1).reduce((sum, entry) => sum + entry.size, 0);

  // Clear every other component, then trim to the kept bounding box.
  for (let p = 0; p < total; p += 1) {
    if (labels[p] !== keep.id) {
      rgba[p * 4 + 3] = 0;
    }
  }

  const cropW = keep.maxX - keep.minX + 1;
  const cropH = keep.maxY - keep.minY + 1;
  const crop = Buffer.alloc(cropW * cropH * 4);
  for (let y = 0; y < cropH; y += 1) {
    const srcStart = ((keep.minY + y) * width + keep.minX) * 4;
    rgba.copy(crop, y * cropW * 4, srcStart, srcStart + cropW * 4);
  }

  return {
    file: path.basename(file),
    crop,
    width: cropW,
    height: cropH,
    droppedPixels: dropped,
    components: components.length,
  };
}

/**
 * Premultiplied lanczos resize: filtering rgba straight would drag the
 * transparent black underneath into the contour and darken it.
 */
async function resized(sprite, targetW, targetH) {
  const premultiplied = Buffer.from(sprite.crop);
  for (let p = 0; p < sprite.width * sprite.height; p += 1) {
    const a = premultiplied[p * 4 + 3] / 255;
    premultiplied[p * 4] = Math.round(premultiplied[p * 4] * a);
    premultiplied[p * 4 + 1] = Math.round(premultiplied[p * 4 + 1] * a);
    premultiplied[p * 4 + 2] = Math.round(premultiplied[p * 4 + 2] * a);
  }
  const { data } = await sharp(premultiplied, {
    raw: { width: sprite.width, height: sprite.height, channels: 4 },
  })
    .resize(targetW, targetH, { kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let p = 0; p < targetW * targetH; p += 1) {
    const a = data[p * 4 + 3];
    if (a === 0 || a === 255) continue;
    for (let c = 0; c < 3; c += 1) {
      data[p * 4 + c] = Math.min(255, Math.round((data[p * 4 + c] * 255) / a));
    }
  }
  return sharp(data, { raw: { width: targetW, height: targetH, channels: 4 } })
    .png()
    .toBuffer();
}

async function writeCell(sprite, cellW, cellH, boxW, boxH, left, top, outFile) {
  const scale = Math.min(boxW / sprite.width, boxH / sprite.height);
  const w = Math.max(1, Math.round(sprite.width * scale));
  const h = Math.max(1, Math.round(sprite.height * scale));
  const scaled = await resized(sprite, w, h);
  const x = left ?? Math.round((cellW - w) / 2);
  const y = top ?? Math.round((cellH - h) / 2);
  await sharp({
    create: {
      width: cellW,
      height: cellH,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: scaled, left: x, top: y }])
    .png({ compressionLevel: 9 })
    .toFile(outFile);
  return { w, h, x, y };
}

/** Reports the pixels that still look like the removed backdrop. */
async function inspect(outFile) {
  const { data, info } = await sharp(outFile)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let opaque = 0;
  let magenta = 0;
  for (let p = 0; p < info.width * info.height; p += 1) {
    const i = p * 4;
    if (data[i + 3] < 128) continue;
    opaque += 1;
    if (magentaScore(data[i], data[i + 1], data[i + 2]) > 90) magenta += 1;
  }
  const cornerAlpha = [0, info.width - 1, (info.height - 1) * info.width, info.width * info.height - 1]
    .map((p) => data[p * 4 + 3]);
  return {
    size: `${info.width}x${info.height}`,
    opaque,
    magenta,
    cornerAlpha: cornerAlpha.join('/'),
    kb: (fs.statSync(outFile).size / 1024).toFixed(1),
  };
}

const ENEMY_OUTPUTS = [
  { prefix: 'Sabretooth_tiger', out: 'stone_crawler.png', size: 64 },
  { prefix: 'Drawing_prehistoric_wild_boar', out: 'stone_ram.png', size: 64 },
  { prefix: 'Prehistoric_hunter', out: 'stone_slinger.png', size: 64 },
  { prefix: 'Cave_bear', out: 'stone_brute.png', size: 64 },
  { prefix: 'Pixel_art_woolly_mammoth', out: 'boss_stone.png', size: 96 },
];

const report = [];

for (const target of ENEMY_OUTPUTS) {
  const sprite = await extractSprite(findSource(target.prefix));
  const inset = Math.round(target.size * 0.06);
  const outFile = path.join(OUT_DIR, target.out);
  const box = target.size - inset * 2;
  const placed = await writeCell(
    sprite,
    target.size,
    target.size,
    box,
    box,
    undefined,
    undefined,
    outFile,
  );
  report.push({
    out: target.out,
    src: sprite.file,
    trim: `${sprite.width}x${sprite.height}`,
    placed: `${placed.w}x${placed.h}@${placed.x},${placed.y}`,
    droppedPixels: sprite.droppedPixels,
    components: sprite.components,
    ...(await inspect(outFile)),
  });
}

// --- Caveman pair: identical visible height, centre X and foot baseline. -----
const idleSprite = await extractSprite(findSource('Guerrero_cavern'));
const walkSprite = await extractSprite(findSource('Creating_character_walking_cycle'));

let playerHeight = PLAYER_HEIGHT;
const widest = Math.max(
  idleSprite.width * (playerHeight / idleSprite.height),
  walkSprite.width * (playerHeight / walkSprite.height),
);
if (widest > PLAYER_MAX_WIDTH) {
  playerHeight = Math.floor((playerHeight * PLAYER_MAX_WIDTH) / widest);
}

const baseline = PLAYER_CELL - PLAYER_BASELINE_MARGIN;

async function writePlayerFrame(sprite, outFile) {
  const w = Math.max(1, Math.round(sprite.width * (playerHeight / sprite.height)));
  const scaled = await resized(sprite, w, playerHeight);
  const x = Math.round((PLAYER_CELL - w) / 2);
  const y = baseline - playerHeight + 1;
  await sharp({
    create: {
      width: PLAYER_CELL,
      height: PLAYER_CELL,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: scaled, left: x, top: y }])
    .png({ compressionLevel: 9 })
    .toFile(outFile);
  return { w, h: playerHeight, x, y };
}

const playerStoneFile = path.join(OUT_DIR, 'player_stone.png');
const playerFile = path.join(OUT_DIR, 'player.png');
const frame0 = await writePlayerFrame(idleSprite, playerStoneFile);
const frame1 = await writePlayerFrame(walkSprite, playerStoneFile.replace('.png', '_walk_frame1.png'));
fs.copyFileSync(playerStoneFile, playerFile);

const walkSheetFile = path.join(OUT_DIR, 'player_stone_walk.png');
await sharp({
  create: {
    width: PLAYER_CELL * 2,
    height: PLAYER_CELL,
    channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  },
})
  .composite([
    { input: playerStoneFile, left: 0, top: 0 },
    { input: playerStoneFile.replace('.png', '_walk_frame1.png'), left: PLAYER_CELL, top: 0 },
  ])
  .png({ compressionLevel: 9 })
  .toFile(walkSheetFile);
fs.rmSync(playerStoneFile.replace('.png', '_walk_frame1.png'));

for (const [out, file, placed, sprite] of [
  ['player_stone.png', playerStoneFile, frame0, idleSprite],
  ['player.png', playerFile, frame0, idleSprite],
  ['player_stone_walk.png', walkSheetFile, { w: frame0.w + frame1.w, h: playerHeight }, idleSprite],
]) {
  report.push({
    out,
    src: sprite.file,
    trim: `${sprite.width}x${sprite.height}`,
    placed: `${placed.w}x${placed.h}`,
    droppedPixels: sprite.droppedPixels,
    components: sprite.components,
    ...(await inspect(file)),
  });
}

console.log(JSON.stringify({ playerHeight, baseline, report }, null, 2));
