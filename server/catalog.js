// Products sold for Pi (user-to-app payments). Prices are placeholders: tune them after you see real usage.
// Nothing here affects leaderboard fairness: hints always carry a time penalty, the rest is cosmetic or convenience.
export const MAX_SHIELDS = 3;

export const CATALOG = Object.freeze({
  shield: { id: 'shield', amount: 0.2, kind: 'consumable', memo: 'GridLeague: Streak Shield (protects one missed day)' },
  hints5: { id: 'hints5', amount: 0.1, kind: 'consumable', memo: 'GridLeague: 5 extra hints' },
  theme_aurora: { id: 'theme_aurora', amount: 0.3, kind: 'theme', theme: 'aurora', memo: 'GridLeague: Aurora theme' },
  theme_sunset: { id: 'theme_sunset', amount: 0.3, kind: 'theme', theme: 'sunset', memo: 'GridLeague: Sunset theme' },
  theme_paper: { id: 'theme_paper', amount: 0.3, kind: 'theme', theme: 'paper', memo: 'GridLeague: Paper theme' },
  supporter: { id: 'supporter', amount: 0.5, kind: 'badge', memo: 'GridLeague: Supporter badge' },
});

export const FREE_THEMES = ['default', 'light', 'contrast'];
export const PAID_THEMES = ['aurora', 'sunset', 'paper'];

export function publicCatalog() {
  return Object.values(CATALOG).map(({ id, amount, kind, theme }) => ({ id, amount, kind, theme: theme || null }));
}
