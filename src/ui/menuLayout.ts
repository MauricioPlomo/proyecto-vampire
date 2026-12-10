/**
 * Pure layout math for the main menu: header + tab rail + content/CTA bounds
 * and the two card grids. Kept free of Phaser so it stays unit-testable.
 */

export type MenuTab = 'heroes' | 'forge';

export interface MenuLayoutMetrics {
  width: number;
  height: number;
  margin: number;
  isShort: boolean;
  isVeryShort: boolean;
  titleY: number;
  titleFontSize: number;
  dividerY: number;
  subtitleY: number;
  tabY: number;
  tabW: number;
  tabH: number;
  tabGap: number;
  tabStartX: number;
  settingsW: number;
  contentTop: number;
  cardsAreaTop: number;
  cardsAreaH: number;
  cardsAreaW: number;
  ctaY: number;
  ctaH: number;
  ctaW: number;
}

export interface MenuGridMetrics {
  cols: number;
  rows: number;
  cardW: number;
  cardH: number;
  gapX: number;
  gapY: number;
}

/**
 * Header + tab rail + content/CTA bounds. Keeps the tab pair and the settings
 * button on one centred row on every width, and reserves the bottom strip for
 * the single protagonist CTA so nothing is ever cut off.
 */
export function computeMenuLayout(width: number, height: number): MenuLayoutMetrics {
  const isVeryShort = height < 480;
  const isShort = height < 640;
  const margin = isVeryShort ? 12 : isShort ? 16 : 24;
  const titleFontSize = width >= 760 ? (isShort ? 30 : 40) : width < 420 ? 22 : 27;
  // The mute button and the coin wallet own the first row: the title starts
  // below them, so narrow phones never overlap the logo with the wallet.
  const headerH = isVeryShort ? 28 : 32;
  const headerBottom = margin + headerH;
  const titleY = Math.max(
    margin + (isShort ? 22 : 34),
    headerBottom + (isVeryShort ? 10 : 14) + titleFontSize / 2,
  );
  const dividerY = titleY + (isShort ? 20 : 28);
  const subtitleY = dividerY + (isShort ? 13 : 17);

  const tabH = isVeryShort ? 30 : isShort ? 34 : 42;
  const tabY = subtitleY + (isVeryShort ? 16 : isShort ? 20 : 26) + tabH / 2;
  const tabGap = 8;
  const settingsGap = 10;
  const settingsW = width < 620 ? 86 : 108;
  const maxTabsW = width - margin * 2 - settingsW - settingsGap;
  const tabW = Math.max(96, Math.min(240, (maxTabsW - tabGap) / 2));
  const tabsGroupW = tabW * 2 + tabGap + settingsGap + settingsW;
  const tabStartX = width / 2 - tabsGroupW / 2;

  const contentTop = tabY + tabH / 2 + (isVeryShort ? 10 : isShort ? 12 : 18);
  const ctaH = isVeryShort ? 36 : isShort ? 40 : 50;
  const ctaY = height - margin - ctaH / 2;
  const ctaTop = ctaY - ctaH / 2;
  const cardsAreaTop = contentTop;
  // Reserve the strip above the CTA for the "Héroe: ..." caption so the
  // stacked phone cards never run into it.
  const cardsAreaH = Math.max(96, ctaTop - 28 - cardsAreaTop);
  const cardsAreaW = Math.min(width - margin * 2, 1180);
  const ctaW = Math.min(cardsAreaW, 420);

  return {
    width,
    height,
    margin,
    isShort,
    isVeryShort,
    titleY,
    titleFontSize,
    dividerY,
    subtitleY,
    tabY,
    tabW,
    tabH,
    tabGap,
    tabStartX,
    settingsW,
    contentTop,
    cardsAreaTop,
    cardsAreaH,
    cardsAreaW,
    ctaY,
    ctaH,
    ctaW,
  };
}

/** Three tall hero cards on desktop, one stacked column on phones. */
export function computeHeroGrid(areaW: number, areaH: number, count: number): MenuGridMetrics {
  const safeCount = Math.max(1, count);
  const cols = areaW >= 720 ? 3 : 1;
  const rows = Math.ceil(safeCount / cols);
  const gapX = areaW >= 1000 ? 18 : 14;
  const gapY = 10;
  const cardW = Math.floor((areaW - gapX * (cols - 1)) / cols);
  const rawH = Math.floor((areaH - gapY * (rows - 1)) / rows);
  // Desktop cards use the free vertical space for the portrait + big copy.
  const maxH = cols === 1 ? 168 : 400;
  return {
    cols,
    rows,
    cardW,
    cardH: Math.max(96, Math.min(maxH, rawH)),
    gapX,
    gapY,
  };
}

/** Forge cards: three columns, two or a single readable column on phones. */
export function computeForgeGrid(areaW: number, areaH: number, count: number): MenuGridMetrics {
  const safeCount = Math.max(1, count);
  const cols = areaW >= 660 ? 3 : areaW >= 480 ? 2 : 1;
  const rows = Math.ceil(safeCount / cols);
  const gapX = areaW < 640 ? 12 : areaW >= 1000 ? 22 : 16;
  const gapY = areaH < 300 ? 8 : 12;
  const cardW = Math.floor((areaW - gapX * (cols - 1)) / cols);
  const rawH = Math.floor((areaH - gapY * (rows - 1)) / rows);
  const maxH = cols === 1 ? 92 : 190;
  return {
    cols,
    rows,
    cardW,
    cardH: Math.max(46, Math.min(maxH, rawH)),
    gapX,
    gapY,
  };
}
