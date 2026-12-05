import { KINDS, generatePuzzle } from '../../shared/sudoku.js';
import { ApiError, api, loadMe } from '../api.js';
import { createBoard } from '../board.js';
import { h } from '../h.js';
import { icon } from '../icons.js';
import { fmt, fmtClock, t } from '../i18n.js';
import { ensureSignedIn } from '../session.js';
import { patch, serverNow, state, store } from '../state.js';
import { modal, share, toast } from '../ui.js';

const progressKey = (day, kind) => `gl:p:${state.user?.refCode}:${day}:${kind}`;

function loadProgress(day, kind, puzzle) {
  try {
    const saved = JSON.parse(store.get(progressKey(day, kind)) || 'null');
    if (saved && saved.puzzle === puzzle && Array.isArray(saved.values)) return saved;
  } catch {
    /* corrupted entry: ignore */
  }
  return null;
}

/** The playing surface: header, board, tools and number pad. `opts.onHint` / `opts.onComplete` do the I/O. */
function gameScreen({ kind, title, puzzle, saved, hints = [], getElapsed, hintsLeft, onPersist, onHint, onComplete }) {
  const n = KINDS[kind].n;
  let left = hintsLeft; // null = unlimited (practice)
  let completing = false;
  let persistTimer = null;

  const board = createBoard({
    kind,
    puzzle,
    values: saved?.values,
    notes: saved?.notes,
    hints,
    onChange: () => {
      refreshPad();
      if (onPersist) {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => onPersist(board.progress()), 250);
      }
      if (board.isComplete() && !completing) finish();
    },
  });

  const timer = h('span', { class: 'chip timer', role: 'timer', 'aria-label': t('play.time') }, fmtClock(getElapsed()));
  const interval = setInterval(() => {
    timer.textContent = fmtClock(getElapsed());
  }, 500);

  const hintCount = h('span', { class: 'count' });
  const notesBtn = h('button', { type: 'button', class: 'tool', 'aria-pressed': 'false', onclick: () => board.toggleNotes() }, icon('pencil'), t('play.notes'));
  board.onMode = (on) => notesBtn.setAttribute('aria-pressed', String(on));
  const hintBtn = h('button', { type: 'button', class: 'tool', onclick: askHint }, icon('bulb'), t('play.hint'), hintCount);
  const tools = h(
    'div',
    { class: 'tools' },
    h('button', { type: 'button', class: 'tool', onclick: () => board.undo() }, icon('undo'), t('play.undo')),
    h('button', { type: 'button', class: 'tool', onclick: () => board.erase() }, icon('eraser'), t('play.erase')),
    notesBtn,
    hintBtn,
  );
  const pad = h('div', { class: 'pad' });
  pad.style.setProperty('--padcols', String(n));
  const padButtons = [];
  for (let d = 1; d <= n; d++) {
    const b = h('button', { type: 'button', 'aria-label': String(d), onclick: () => board.input(d) }, String(d));
    padButtons.push(b);
    pad.append(b);
  }

  function refreshHintCount() {
    hintCount.textContent = left == null ? '' : fmt(left);
  }
  function refreshPad() {
    const c = board.counts();
    padButtons.forEach((b, i) => b.classList.toggle('done', c[i] >= n));
  }

  async function askHint() {
    if (!board.canHint()) return toast(t('play.pickCell'));
    const cell = board.selected();
    try {
      const r = await onHint(cell);
      if (r.left != null) left = r.left;
      board.applyHint(cell, r.digit);
      refreshHintCount();
    } catch (err) {
      if (err.code === 'no_hints') {
        modal({
          title: t('play.noHints'),
          body: h('p', { class: 'muted' }, t('play.noHintsBody')),
          actions: [
            { label: t('nav.store'), primary: true, onClick: () => { location.hash = '#/store'; } },
            { label: t('common.close') },
          ],
        });
      } else toast(t('common.error'), 'bad');
    }
  }

  async function finish() {
    completing = true;
    board.setLocked(true);
    try {
      await onComplete(board.grid());
    } catch (err) {
      completing = false;
      board.setLocked(false);
      if (err.code === 'incorrect') toast(t('play.incorrect'), 'bad');
      else if (err.code === 'day_over') toast(t('play.dayOver'), 'bad');
      else if (err.code === 'locked') toast(t('play.locked'), 'bad');
      else toast(t('common.error'), 'bad');
    }
  }

  const head = h(
    'div',
    { class: 'game-head' },
    h('button', { type: 'button', class: 'back', 'aria-label': t('common.back'), onclick: () => { location.hash = '#/'; } }, icon('back')),
    h('h2', null, title),
    timer,
  );
  const el = h('section', { class: 'stack' }, head, board.el, tools, pad);
  refreshHintCount();
  refreshPad();
  return {
    el,
    board,
    destroy() {
      clearInterval(interval);
      if (persistTimer) {
        clearTimeout(persistTimer);
        onPersist?.(board.progress());
      }
    },
  };
}

function rows(items) {
  return h(
    'div',
    { class: 'list' },
    items.map(([k, v]) => h('div', { class: 'item' }, h('span', { class: 'grow' }, k), h('b', { class: 'pts' }, v))),
  );
}

function resultSheet(res, kind, day) {
  const r = res.result;
  const items = [
    [t('play.time'), fmtClock(r.timeMs)],
    [t('play.rank'), t('play.rankOf', { rank: fmt(res.rank), total: fmt(res.solvers) })],
    [t('play.streak'), `${fmt(res.streak)} ${t('play.days')}`],
  ];
  if (r.hintsUsed) items.push([t('play.hintsUsed'), fmt(r.hintsUsed)]);
  const body = [
    h('div', { class: 'center' }, h('div', { class: 'result-points' }, `+${fmt(r.points)}`), h('p', { class: 'muted' }, t('play.pointsLabel'))),
    h('div', { class: 'gap12' }),
    rows(items),
  ];
  if (res.shieldsUsed) body.push(h('p', { class: 'small mt10 row-flex' }, icon('shield'), t('play.shieldUsed')));
  if (res.referral?.shieldForYou) body.push(h('p', { class: 'small mt10 row-flex' }, icon('star'), t('play.refBonus')));
  const text = t('play.shareText', { app: state.cfg.appName, day, kind: t(`kind.${kind}`), time: fmtClock(r.timeMs), streak: fmt(res.streak) });
  modal({
    title: t('play.solved'),
    body,
    actions: [
      {
        label: t('play.share'),
        primary: true,
        keepOpen: true,
        onClick: async () => {
          const out = await share(text, state.cfg.publicUrl || location.origin);
          if (out === 'copied') toast(t('common.copied'), 'good');
        },
      },
      { label: t('play.leaderboard'), onClick: () => { location.hash = '#/league/today'; } },
      { label: t('play.home'), onClick: () => { location.hash = '#/'; } },
    ],
  });
}

export function dailyView(kind) {
  const el = h('div', { class: 'stack' }, h('div', { class: 'skeleton' }));
  let screen = null;
  let dead = false;

  (async () => {
    if (!(await ensureSignedIn())) {
      location.hash = '#/';
      return;
    }
    let res;
    try {
      res = await api('POST', '/api/play/start', { kind });
    } catch (err) {
      el.replaceChildren(
        h('div', { class: 'card center stack' }, h('p', null, err instanceof ApiError && err.code === 'offline' ? t('common.offline') : t('common.error')),
          h('button', { class: 'btn primary', type: 'button', onclick: () => location.reload() }, t('common.retry'))),
      );
      return;
    }
    if (dead) return;
    patch({ offset: res.serverNow - Date.now() });
    if (res.status === 'solved') {
      el.replaceChildren(solvedCard(res, kind));
      return;
    }
    const today = state.today;
    const hintsLeft = (today?.freeHintsLeft ?? 0) + (state.user?.extraHints ?? 0);
    let left = hintsLeft;
    screen = gameScreen({
      kind,
      title: t(`kind.${kind}`),
      puzzle: res.puzzle,
      saved: loadProgress(res.day, kind, res.puzzle),
      hints: res.hints,
      getElapsed: () => serverNow() - res.startedAt,
      hintsLeft,
      onPersist: (p) => store.set(progressKey(res.day, kind), JSON.stringify({ puzzle: res.puzzle, values: p.values, notes: p.notes })),
      onHint: async (cell) => {
        const r = await api('POST', '/api/play/hint', { kind, day: res.day, cell });
        left = r.freeHintsLeft + r.extraHints;
        patch({ user: { ...state.user, extraHints: r.extraHints } });
        return { digit: r.digit, left };
      },
      onComplete: async (grid) => {
        const out = await api('POST', '/api/play/submit', { kind, day: res.day, grid });
        store.remove(progressKey(res.day, kind));
        await loadMe().catch(() => {});
        resultSheet(out, kind, res.day);
      },
    });
    el.replaceChildren(screen.el);
  })();

  return { el, destroy: () => { dead = true; screen?.destroy(); } };
}

function solvedCard(res, kind) {
  const r = res.result;
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'game-head' },
      h('button', { type: 'button', class: 'back', 'aria-label': t('common.back'), onclick: () => { location.hash = '#/'; } }, icon('back')),
      h('h2', null, t(`kind.${kind}`))),
    h('div', { class: 'card center stack' },
      h('div', { class: 'result-points' }, `+${fmt(r.points)}`),
      h('p', { class: 'muted' }, `${t('play.alreadySolved')} · ${fmtClock(r.timeMs)}`)),
    h('a', { class: 'btn primary block', href: '#/league/today' }, icon('trophy'), t('play.leaderboard')),
  );
}

const PRACTICE = ['quick', 'mini', 'classic'];

export function practiceView(kind) {
  if (!kind || !PRACTICE.includes(kind)) {
    const card = (k) => h('a', { class: 'card puzzle-card plain', href: `#/practice/${k}` },
      h('div', { class: 'grow' }, h('h3', null, t(`kind.${k}`)), h('p', { class: 'muted small' }, t(`kind.${k}Desc`))),
      icon('bolt'));
    return {
      el: h('div', { class: 'stack' },
        h('div', { class: 'game-head' },
          h('button', { type: 'button', class: 'back', 'aria-label': t('common.back'), onclick: () => { location.hash = '#/'; } }, icon('back')),
          h('h2', null, t('home.practice'))),
        h('p', { class: 'muted' }, t('practice.intro')),
        PRACTICE.map(card)),
      destroy() {},
    };
  }
  const host = h('div', { class: 'stack' });
  let screen = null;
  let dead = false;
  const start = () => {
    screen?.destroy();
    host.replaceChildren(h('div', { class: 'skeleton' }));
    setTimeout(() => {
      if (dead) return;
      const seed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
      const { puzzle } = generatePuzzle(kind, seed);
      const began = Date.now();
      screen = gameScreen({
        kind,
        title: `${t(`kind.${kind}`)} · ${t('home.practice')}`,
        puzzle,
        getElapsed: () => Date.now() - began,
        hintsLeft: null,
        onHint: async (cell) => {
          const solved = (await import('../../shared/sudoku.js')).solve(puzzle, kind, { limit: 1 }).solution;
          return { digit: solved[cell], left: null };
        },
        onComplete: async () => {
          modal({
            title: t('play.solved'),
            body: h('p', { class: 'muted' }, `${t('play.practiceDone')} ${fmtClock(Date.now() - began)}`),
            actions: [
              { label: t('play.newPuzzle'), primary: true, onClick: () => start() },
              { label: t('play.home'), onClick: () => { location.hash = '#/'; } },
            ],
          });
        },
      });
      host.replaceChildren(screen.el);
    }, 20);
  };
  start();
  return { el: host, destroy: () => { dead = true; screen?.destroy(); } };
}
