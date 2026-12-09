export interface RunResult {
  kills: number;
  level: number;
  survivedMs: number;
  eraIndex: number;
  victory: boolean;
}

export interface RunRecord extends RunResult {
  score: number;
  runs: number;
  victories: number;
}

/**
 * Converts a finished run into a single comparable score so the menu can show
 * a persistent goal and every death still feels like progress. Victories are
 * worth more than double because completing all three eras is the long hunt.
 */
export function computeRunScore(result: RunResult): number {
  const seconds = Math.max(0, Math.floor(result.survivedMs / 1000));
  const base =
    Math.min(seconds, 900) + Math.max(0, result.kills) * 3 + Math.max(1, result.level) * 25 + Math.max(0, result.eraIndex) * 120;
  return Math.round(base * (result.victory ? 2.2 : 1));
}

export function createEmptyRecord(): RunRecord {
  return {
    score: 0,
    kills: 0,
    level: 1,
    survivedMs: 0,
    eraIndex: 0,
    victory: false,
    runs: 0,
    victories: 0,
  };
}
