/**
 * Builds game sprites from AI-generated JPEGs.
 *
 * The image generator returns JPEG (no alpha) on a flat magenta backdrop, so
 * every sprite needs a real matte rather than a prompt that claims transparency.
 *
 * Pipeline per asset: sample the backdrop colour -> alpha ramp by colour
 * distance -> bleed interior colour into the fringe (kills pink halos) ->
 * trim to content -> fit inside a square canvas.
 *
 * Usage: node scripts/build-sprites.mjs
 * Sources live in tmp-art/ (git-ignored). Outputs are committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC_DIR = 'tmp-art';
const OUT_DIR = 'public/assets';

/** Output size is 6x the on-screen size so sprites stay crisp on HiDPI screens. */
const TARGETS = [
  { src: 'player_stone.jpg', out: 'entities/player_stone.png', size: 192 },
  { src: 'player_medieval.jpg', out: 'entities/player_medieval.png', size: 192 },
  { src: 'player_future.jpg', out: 'entities/player_future.png', size: 192 },
  { src: 'boss_stone.jpg', out: 'entities/boss_stone.png', size: 224 },
  { src: 'boss_medieval.jpg', out: 'entities/boss_medieval.png', size: 224 },
  { src: 'boss_future.jpg', out: 'entities/boss_future.png', size: 224 },
  { src: 'stone_crawler.jpg', out: 'entities/stone_crawler.png', size: 160 },
  { src: 'stone_brute.jpg', out: 'entities/stone_brute.png', size: 160 },
  { src: 'stone_slinger.jpg', out: 'entities/stone_slinger.png', size: 160 },
  { src: 'stone_ram.jpg', out: 'entities/stone_ram.png', size: 160 },
  { src: 'medieval_imp.jpg', out: 'entities/medieval_imp.png', size: 160 },
  { src: 'medieval_knight.jpg', out: 'entities/medieval_knight.png', size: 160 },
  { src: 'medieval_crossbowman.jpg', out: 'entities/medieval_crossbowman.png', size: 160 },
  { src: 'medieval_lancer.jpg', out: 'entities/medieval_lancer.png', size: 160 },
  { src: 'future_drone.jpg', out: 'entities/future_drone.png', size: 160 },
  { src: 'future_titan.jpg', out: 'entities/future_titan.png', size: 160 },
  { src: 'future_sniper.jpg', out: 'entities/future_sniper.png', size: 160 },
  { src: 'future_striker.jpg', out: 'entities/future_striker.png', size: 160 },
  { src: 'weapon_stone.jpg', out: 'weapons/stone.png', size: 96 },
  { src: 'weapon_crossbow.jpg', out: 'weapons/crossbow.png', size: 96 },
  { src: 'weapon_laser.jpg', out: 'weapons/laser.png', size: 96 },
  { src: 'prop_xp_gem.jpg', out: 'props/xp_gem.png', size: 96 },
  { src: 'prop_coin.jpg', out: 'props/coin.png', size: 96 },
  { src: 'prop_chest.jpg', out: 'props/chest.png', size: 144 },
  { src: 'prop_gold_chest.jpg', out: 'props/gold_chest.png', size: 144 },
  { src: 'prop_heal.jpg', out: 'props/heal_food.png', size: 128 },
  { src: 'prop_magnet.jpg', out: 'props/total_magnet.png', size: 128 },
  { src: 'prop_frenzy.jpg', out: 'props/frenzy_boost.png', size: 128 },
  { src: 'prop_stone_urn.jpg', out: 'props/stone_urn.png', size: 112 },
  { src: 'prop_stone_totem.jpg', out: 'props/stone_totem.png', size: 128 },
  { src: 'prop_medieval_barrel.jpg', out: 'props/medieval_barrel.png', size: 128 },
  { src: 'prop_medieval_crate.jpg', out: 'props/medieval_crate.png', size: 128 },
  { src: 'prop_future_capsule.jpg', out: 'props/future_capsule.png', size: 128 },
  { src: 'prop_future_beacon.jpg', out: 'props/future_beacon.png', size: 128 },
];

const ALPHA_LOW = 52;
const ALPHA_HIGH = 104;
const TRIM_ALPHA = 16;

function colorDistance(r, g, b, key) {
  const dr = r - key.r;
  const dg = g - key.g;
  const db = b - key.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Samples the flat backdrop from the image corners (median of 4 samples). */
function sampleBackdrop(data, width, height, channels) {
  const at = (x, y) => {
    const i = (y * width + x) * channels;
    return { r: data[i], g: data[i + 1], b: data[i + 2] };
  };
  const samples = [
    at(3, 3),
    at(width - 4, 3),
    at(3, height - 4),
    at(width - 4, height - 4),
  ];
  const avg = (key) =>
    Math.round(samples.reduce((sum, s) => sum + s[key], 0) / samples.length);
  return { r: avg('r'), g: avg('g'), b: avg('b') };
}

async function processAsset(target) {
  const srcPath = path.join(SRC_DIR, target.src);
  if (!fs.existsSync(srcPath)) {
    console.log(`skip ${target.out} (no ${srcPath})`);
    return null;
  }

  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const key = sampleBackdrop(data, width, height, channels);

  const alpha = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p += 1) {
    const i = p * channels;
    const dist = colorDistance(data[i], data[i + 1], data[i + 2], key);
    const t = (dist - ALPHA_LOW) / (ALPHA_HIGH - ALPHA_LOW);
    alpha[p] = Math.max(0, Math.min(1, t)) * 255;
  }

  // Bleed solid interior colour outward so anti-aliased edges keep object
  // colour instead of a pink fringe from the removed backdrop.
  const rgb = new Uint8ClampedArray(width * height * 3);
  for (let p = 0; p < width * height; p += 1) {
    const i = p * channels;
    rgb[p * 3] = data[i];
    rgb[p * 3 + 1] = data[i + 1];
    rgb[p * 3 + 2] = data[i + 2];
  }
  for (let pass = 0; pass < 3; pass += 1) {
    const next = rgb.slice();
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const p = y * width + x;
        if (alpha[p] >= 250) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const q = (y + dy) * width + (x + dx);
            if (alpha[q] < 245) continue;
            r += rgb[q * 3];
            g += rgb[q * 3 + 1];
            b += rgb[q * 3 + 2];
            n += 1;
          }
        }
        if (n > 0) {
          next[p * 3] = r / n;
          next[p * 3 + 1] = g / n;
          next[p * 3 + 2] = b / n;
        }
      }
    }
    rgb.set(next);
  }

  // Bounding box of visible pixels, then a small padding margin.
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x] <= TRIM_ALPHA) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) {
    console.log(`skip ${target.out} (no opaque pixels; backdrop ${JSON.stringify(key)})`);
    return null;
  }

  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.05);
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;

  const cropped = Buffer.alloc(cropW * cropH * 4);
  for (let y = 0; y < cropH; y += 1) {
    for (let x = 0; x < cropW; x += 1) {
      const srcP = (y + minY) * width + (x + minX);
      const dst = (y * cropW + x) * 4;
      cropped[dst] = rgb[srcP * 3];
      cropped[dst + 1] = rgb[srcP * 3 + 1];
      cropped[dst + 2] = rgb[srcP * 3 + 2];
      cropped[dst + 3] = Math.round(alpha[srcP]);
    }
  }

  const outPath = path.join(OUT_DIR, target.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await sharp(cropped, { raw: { width: cropW, height: cropH, channels: 4 } })
    .resize(target.size, target.size, {
      fit: 'contain',
      kernel: 'lanczos3',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toFile(outPath);

  // Report any surviving backdrop-coloured pixels so fringes are caught.
  const check = await sharp(outPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let fringe = 0;
  let opaque = 0;
  for (let p = 0; p < check.info.width * check.info.height; p += 1) {
    const i = p * 4;
    if (check.data[i + 3] < 200) continue;
    opaque += 1;
    if (colorDistance(check.data[i], check.data[i + 1], check.data[i + 2], key) < 40) {
      fringe += 1;
    }
  }

  const bytes = fs.statSync(outPath).size;
  console.log(
    `${target.out} ${target.size}px ${(bytes / 1024).toFixed(1)}KB ` +
      `opaque=${opaque} keyed=${fringe} backdrop=${JSON.stringify(key)}`,
  );
  return { out: target.out, bytes, fringe };
}

const results = [];
for (const target of TARGETS) {
  const result = await processAsset(target);
  if (result) results.push(result);
}

// Base player texture falls back to the stone-era sprite.
const basePlayer = path.join(OUT_DIR, 'entities', 'player.png');
const stonePlayer = path.join(OUT_DIR, 'entities', 'player_stone.png');
if (fs.existsSync(stonePlayer)) {
  fs.copyFileSync(stonePlayer, basePlayer);
  console.log(`entities/player.png <- player_stone.png`);
}

const total = results.reduce((sum, r) => sum + r.bytes, 0);
console.log(`built ${results.length} sprites, ${(total / 1024).toFixed(1)}KB total`);
