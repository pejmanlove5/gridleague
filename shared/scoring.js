// Scoring rules, shared so the browser can show exactly what the server will award.
export const SCORING = Object.freeze({
  mini: Object.freeze({ base: 50, par: 180, hintCost: 5, minTime: 15 }),
  classic: Object.freeze({ base: 100, par: 600, hintCost: 10, minTime: 60 }),
});

/**
 * Points for a solved puzzle.
 *  - faster than par/2 -> x1.5, linearly down to x1.0 at par, down to x0.4 at 3*par, then flat x0.4
 *  - every hint costs `hintCost` points; a solve is always worth at least 10% of base
 *  - times below `minTime` are treated as `minTime` (no extra reward for superhuman speed)
 */
export function scorePlay(kind, timeMs, hints) {
  const s = SCORING[kind];
  if (!s) throw new Error(`unknown kind: ${kind}`);
  const par = s.par * 1000;
  const t = Math.max(timeMs, s.minTime * 1000);
  let factor;
  if (t <= par / 2) factor = 1.5;
  else if (t <= par) factor = 1.5 - (0.5 * (t - par / 2)) / (par / 2);
  else if (t <= 3 * par) factor = 1.0 - (0.6 * (t - par)) / (2 * par);
  else factor = 0.4;
  const raw = Math.round(s.base * factor) - Math.max(0, hints | 0) * s.hintCost;
  return Math.max(Math.ceil(s.base * 0.1), raw);
}
